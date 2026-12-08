#!/usr/bin/env node
// 오늘 브리핑 mp3 만들기(하루 1번).
// 1) 공개 피드 today.json을 한 번 받는다 → 2) 핵심 7개로 원고를 만든다(규칙 기반, LLM 없음)
// 3) ElevenLabs로 mp3 생성(글자별 시각 포함) → 4) site/briefing/ 에 mp3·json을 쓰고 14일치만 남긴다.
//
// 사용: node scripts/build-briefing.mjs --site <gh-pages 폴더> [--dry-run] [--force]
// 환경변수: ELEVENLABS_API_KEY(필수, dry-run 제외), MAX_CHARS_PER_DAY(기본 3000), PUBLIC_BASE, FEED_URL
// 종료 코드: 0 = 만듦 또는 할 일 없음, 1 = 실패(그날 파일 없음, latest.json 그대로)
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, rmSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { speakable, nearlySame } from "./normalize.mjs";
import { mp3Duration } from "./mp3.mjs";

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const SITE = opt("--site") || "site";
const DRY = args.includes("--dry-run") || process.env.DRY_RUN === "true";
const FORCE = args.includes("--force") || process.env.FORCE === "true";
const FEED_FILE = opt("--feed-file"); // 로컬 시험용(네트워크 대신 파일)

const FEED_URL = process.env.FEED_URL || "https://www.symbolika.ai/assets/feeds/today.json";
const PUBLIC_BASE = (process.env.PUBLIC_BASE || "https://sndworks.github.io/symbolika-audio").replace(/\/$/, "");
const MAX_CHARS_PER_DAY = Number(process.env.MAX_CHARS_PER_DAY || 3000);
const CORE_COUNT = 7;
const KEEP_DAYS = 14;
const VOICE = { provider: "elevenlabs", model: "eleven_multilingual_v2", voice_id: "AW5wrnG1jVizOYY7R1Oo", voice_name: "Jiyoung" };
const USER_AGENT = "symbolika-audio/1.0 (+https://github.com/sndworks/symbolika-audio)";

const DIR = join(SITE, "briefing");
const log = (...a) => console.log(...a);
const fail = (msg) => { console.error(`실패: ${msg}`); process.exit(1); };
const chars = (s) => [...s].length;
const readJson = (p, d) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return d; } };
const writeJson = (p, v) => writeFileSync(p, JSON.stringify(v, null, 2) + "\n");
const output = (k, v) => { if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function kstToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

// ---------- 1. 피드 ----------
async function fetchFeed() {
  if (FEED_FILE) return JSON.parse(readFileSync(FEED_FILE, "utf8"));
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(FEED_URL, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      log(`피드 받기 실패(${attempt}/2): ${e.message}`);
      if (attempt === 2) throw e;
      await sleep(60_000); // 사람 속도: 1분 쉬고 한 번만 다시
    }
  }
}

// 앱의 "오늘의 핵심 N"과 같은 규칙: must_read 앞에서부터 slug 중복 없이 7개
function pickCore(feed) {
  const seen = new Set();
  const out = [];
  for (const c of feed.must_read || []) {
    if (!c?.slug || !c.headline || seen.has(c.slug)) continue;
    seen.add(c.slug);
    out.push(c);
    if (out.length === CORE_COUNT) break;
  }
  return out;
}

// ---------- 2. 원고 ----------
const NUM_WORD = ["", "한", "두", "세", "네", "다섯", "여섯", "일곱", "여덟", "아홉", "열"];
const ORDINAL = ["", "첫", "두", "세", "네", "다섯", "여섯", "일곱", "여덟", "아홉", "열"];
const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"];

function opening(date, n) {
  const [y, m, d] = date.split("-").map(Number);
  const wd = WEEKDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const count = n === 1 ? "한" : NUM_WORD[n];
  return `${m}월 ${d}일 ${wd}요일, 심볼리카 오늘의 브리핑입니다. 오늘 꼭 알아야 할 AI 소식 ${count} 가지를 전해 드립니다.`;
}
const CLOSING = "지금까지 심볼리카 오늘의 브리핑이었습니다. 이 브리핑은 AI 음성으로 읽어 드렸습니다. 자세한 내용은 앱에서 기사를 눌러 확인해 보세요.";

function articleParts(card, i, n) {
  const lead = i === n - 1 && n > 1 ? "마지막 소식입니다." : `${ORDINAL[i + 1]} 번째 소식입니다.`;
  const headline = speakable(card.headline, { headline: true });
  const dek = speakable(card.dek || "");
  let soWhat = speakable(card.so_what || "");
  if (soWhat && (nearlySame(soWhat, dek) || nearlySame(soWhat, headline))) soWhat = "";
  const caution = card.unverified ? "아직 확인되지 않은 내용입니다." : "";
  return { lead, headline, caution, dek, soWhat: soWhat ? `왜 중요할까요? ${soWhat}` : "" };
}
const joinParts = (p, withSoWhat = true) => [p.lead, p.headline, p.caution, p.dek, withSoWhat ? p.soWhat : ""].filter(Boolean).join(" ");

// 글자 상한 안으로: 뒤 기사부터 '왜 중요할까요'를 빼고, 그래도 넘으면 뒤 기사를 뺀다
function buildScript(date, cards, limit) {
  let parts = cards.map((c, i) => articleParts(c, i, cards.length));
  const withSo = parts.map(() => true);
  const assemble = () => {
    const segs = [opening(date, parts.length), ...parts.map((p, i) => joinParts(p, withSo[i])), CLOSING];
    return segs;
  };
  let segs = assemble();
  for (let i = parts.length - 1; chars(segs.join("\n\n")) > limit && i >= 0; i--) {
    if (withSo[i] && parts[i].soWhat) { withSo[i] = false; segs = assemble(); }
  }
  while (chars(segs.join("\n\n")) > limit && parts.length > 3) {
    cards = cards.slice(0, -1);
    parts = cards.map((c, i) => articleParts(c, i, cards.length));
    withSo.length = parts.length;
    withSo.fill(false);
    segs = assemble();
  }
  return { cards, segments: segs, text: segs.join("\n\n") };
}

// ---------- 3. 음성 ----------
async function tts(text, key) {
  // 시험용: 실제 호출 없이 주어진 mp3를 쓴다(정렬 정보 없음 → 글자 비율로 어림)
  if (process.env.FAKE_TTS_MP3) return { audio: readFileSync(process.env.FAKE_TTS_MP3), alignment: null };
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${VOICE.voice_id}/with-timestamps?output_format=mp3_44100_128`;
  const body = JSON.stringify({ text, model_id: VOICE.model, voice_settings: { stability: 0.5, similarity_boost: 0.75 } });
  for (let attempt = 1; attempt <= 2; attempt++) {
    const res = await fetch(url, { method: "POST", headers: { "xi-api-key": key, "Content-Type": "application/json", Accept: "application/json" }, body });
    if (res.ok) {
      const j = await res.json();
      const audio = Buffer.from(j.audio_base64 || "", "base64");
      if (audio.length < 10_000) throw new Error(`mp3가 너무 작음(${audio.length}바이트)`);
      return { audio, alignment: j.alignment || j.normalized_alignment };
    }
    const detail = (await res.text()).slice(0, 300).replace(/[A-Za-z0-9_-]{32,}/g, "…");
    // 4xx(키·한도·요청 오류)는 다시 해도 같다. 5xx·429만 한 번 더.
    if (attempt === 2 || (res.status < 500 && res.status !== 429)) throw new Error(`ElevenLabs ${res.status}: ${detail}`);
    log(`ElevenLabs ${res.status}, 30초 뒤 한 번 더`);
    await sleep(30_000);
  }
}

// 각 구간 첫 글자가 소리 나는 시각(초). 정렬 정보가 없으면 글자 비율로 어림한다.
function segmentStarts(text, segments, alignment, duration) {
  const offsets = [];
  let pos = 0;
  for (const s of segments) { const at = text.indexOf(s, pos); offsets.push(at); pos = at + s.length; }
  const ch = alignment?.characters;
  const st = alignment?.character_start_times_seconds;
  if (Array.isArray(ch) && Array.isArray(st) && ch.length === st.length && ch.length > 0) {
    // 정렬 글자를 이어 붙인 문자열의 위치 → 정렬 배열 칸
    const idxOf = [];
    let joined = "";
    ch.forEach((c, k) => { for (let u = 0; u < c.length; u++) idxOf.push(k); joined += c; });
    if (joined === text) return offsets.map((o) => round2(st[idxOf[o]]));
    // 공백 등이 다르면 각 구간 앞 12글자를 찾아 맞춘다
    let from = 0;
    const out = [];
    for (let k = 0; k < segments.length; k++) {
      const probe = segments[k].slice(0, 12);
      const at = joined.indexOf(probe, from);
      if (at < 0) { out.push(round2((offsets[k] / text.length) * duration)); continue; }
      out.push(round2(st[idxOf[at]]));
      from = at + probe.length;
    }
    return out;
  }
  return offsets.map((o) => round2((o / text.length) * duration));
}
const round2 = (x) => Math.round(x * 100) / 100;

// ---------- 4. 내보내기 ----------
function prune(index) {
  const keep = index.briefings.slice(0, KEEP_DAYS);
  const keepDates = new Set(keep.map((b) => b.brief_date));
  for (const f of existsSync(DIR) ? readdirSync(DIR) : []) {
    const m = f.match(/^(\d{4}-\d{2}-\d{2})\.(mp3|json)$/);
    if (m && !keepDates.has(m[1])) { rmSync(join(DIR, f)); log(`지움: ${f}`); }
  }
  index.briefings = keep;
}

async function main() {
  const today = kstToday();
  const feed = await fetchFeed();
  const briefDate = feed.brief_date;
  log(`피드: brief_date=${briefDate}, generated_at=${feed.generated_at}, must_read=${(feed.must_read || []).length}건`);
  if (briefDate !== today && !FEED_FILE) fail(`피드 날짜(${briefDate})가 오늘(KST ${today})이 아님. 지난 피드로 '오늘 브리핑'을 만들지 않음`);

  const core = pickCore(feed);
  if (core.length < 3) fail(`핵심 기사가 ${core.length}건뿐`);

  mkdirSync(DIR, { recursive: true });
  const latest = readJson(join(DIR, "latest.json"), null);
  const usage = readJson(join(DIR, "usage.json"), { max_chars_per_day: MAX_CHARS_PER_DAY, days: {} });
  const usedToday = usage.days[briefDate]?.characters || 0;
  const remaining = MAX_CHARS_PER_DAY - usedToday;

  const built = buildScript(briefDate, core, Math.min(MAX_CHARS_PER_DAY, Math.max(remaining, 0)));
  const ids = built.cards.map((c) => c.article_id || c.slug);
  const briefingId = `${briefDate}-${createHash("sha1").update(ids.join(",")).digest("hex").slice(0, 8)}`;
  const n = chars(built.text);
  log(`원고: ${built.cards.length}건, ${n}자, id=${briefingId}`);
  log("----- 원고 -----\n" + built.text + "\n----------------");
  output("briefing_id", briefingId);
  output("characters", String(n));

  if (latest?.briefing_id === briefingId) { log("같은 브리핑이 이미 있음. 다시 만들지 않음"); output("changed", "false"); return; }
  if (latest?.brief_date === briefDate && !FORCE) {
    log(`오늘(${briefDate}) 브리핑이 이미 있음(${latest.briefing_id}). 기사 구성이 바뀌었지만 하루 1번 원칙으로 다시 만들지 않음(force로만 교체)`);
    output("changed", "false");
    return;
  }
  if (n > remaining) fail(`하루 글자 상한 초과: 오늘 이미 ${usedToday}자, 이번 ${n}자, 상한 ${MAX_CHARS_PER_DAY}자`);
  if (DRY) { log("dry-run: 음성 생성과 파일 쓰기를 건너뜀"); output("changed", "false"); return; }

  const key = process.env.ELEVENLABS_API_KEY;
  if (!key && !process.env.FAKE_TTS_MP3) fail("ELEVENLABS_API_KEY 없음");

  let audio, alignment;
  try {
    ({ audio, alignment } = await tts(built.text, key));
  } catch (e) {
    fail(`음성 생성 실패: ${e.message}. 오늘 파일을 만들지 않음`);
  }
  const duration = mp3Duration(audio);
  if (!(duration > 30)) fail(`mp3 길이가 이상함(${duration}초)`);
  // 사용량 기록(성공한 생성만. 실패한 요청은 ElevenLabs가 글자를 차감하지 않는다)
  usage.max_chars_per_day = MAX_CHARS_PER_DAY;
  usage.days[briefDate] = { characters: usedToday + n, runs: (usage.days[briefDate]?.runs || 0) + 1 };
  const recentDays = Object.keys(usage.days).sort().slice(-60);
  usage.days = Object.fromEntries(recentDays.map((d) => [d, usage.days[d]]));
  writeJson(join(DIR, "usage.json"), usage);

  const starts = segmentStarts(built.text, built.segments, alignment, duration);

  const mp3Name = `${briefDate}.mp3`;
  const record = {
    schema: 1,
    brief_date: briefDate,
    briefing_id: briefingId,
    generated_at: new Date().toISOString(),
    feed: { url: FEED_URL, generated_at: feed.generated_at, brief_date: briefDate },
    audio_url: `${PUBLIC_BASE}/briefing/${mp3Name}`,
    audio_bytes: audio.length,
    duration_seconds: round2(duration),
    voice: { provider: VOICE.provider, model: VOICE.model, voice_name: VOICE.voice_name },
    ai_voice_notice: "AI 음성으로 읽어 드립니다",
    characters: n,
    items: built.cards.map((c, i) => ({
      index: i + 1,
      article_id: c.article_id || null,
      slug: c.slug,
      url: `https://www.symbolika.ai/ai/${c.slug}/`,
      headline: c.headline,
      start_seconds: starts[i + 1],
      end_seconds: starts[i + 2] ?? round2(duration),
    })),
    outro_start_seconds: starts[starts.length - 1],
    script: built.text,
  };

  // 성공했을 때만 파일을 쓴다(mp3 → 날짜 json → latest.json 순서)
  writeFileSync(join(DIR, mp3Name), audio);
  writeJson(join(DIR, `${briefDate}.json`), record);
  // 더 옛 날짜로 latest를 되돌리지 않는다
  if (!latest || latest.brief_date <= briefDate) writeJson(join(DIR, "latest.json"), record);

  const index = readJson(join(DIR, "index.json"), { briefings: [] });
  index.briefings = [
    { brief_date: briefDate, briefing_id: briefingId, audio_url: record.audio_url, json_url: `${PUBLIC_BASE}/briefing/${briefDate}.json`, duration_seconds: record.duration_seconds },
    ...index.briefings.filter((b) => b.brief_date !== briefDate),
  ].sort((a, b) => b.brief_date.localeCompare(a.brief_date));
  prune(index);
  index.updated_at = record.generated_at;
  index.latest_url = `${PUBLIC_BASE}/briefing/latest.json`;
  writeJson(join(DIR, "index.json"), index);

  log(`만듦: ${mp3Name} ${audio.length}바이트, ${record.duration_seconds}초, ${n}자`);
  for (const it of record.items) log(`  ${it.index}. ${it.start_seconds}s ${it.headline}`);
  output("changed", "true");
  output("duration", String(record.duration_seconds));
}

main().catch((e) => fail(e.stack || e.message));
