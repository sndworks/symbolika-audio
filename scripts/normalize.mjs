// 화면용 문장을 "귀로 듣는 원고"로 바꾸는 규칙(LLM 없음).
// 순서가 중요하다: 괄호·URL 정리 → 숫자·단위·코드 → 이름 읽기(사전) → 일반 영어 단어 → 남은 영문 약어 → 문장 끝 높임 → 기호 정리.
import { readFileSync } from "node:fs";

const PRON = JSON.parse(readFileSync(new URL("./pronunciations.json", import.meta.url), "utf8"));
const LETTERS = PRON.letters;
const ACRONYMS = PRON.acronyms;
// 긴 것부터 바꿔야 "Sam Altman"이 "Altman"보다 먼저 잡힌다
const byLength = (o) => Object.keys(o).sort((a, b) => b.length - a.length).map((k) => [k, o[k]]);
const esc = (k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// 이름·약어는 대소문자 그대로, 일반 단어는 대소문자 무시
const CASED = byLength({ ...PRON.words, ...ACRONYMS });
const COMMON = byLength(PRON.common);

const HANGUL0 = 0xac00;
const isHangul = (ch) => ch >= "가" && ch <= "힣";
const jong = (ch) => (ch.charCodeAt(0) - HANGUL0) % 28;
const withJong = (ch, j) => String.fromCharCode(ch.charCodeAt(0) - jong(ch) + j);
const J_N = 4, J_L = 8, J_B = 17;

// 끝소리: { jong: 받침 있음, rieul: 받침이 ㄹ }. 숫자는 읽는 소리(10 십, 100 백, 1 일, 3 삼…). 영문 등은 null.
function lastSound(s) {
  const ch = s ? s.slice(-1) : "";
  if (isHangul(ch)) return { jong: jong(ch) !== 0, rieul: jong(ch) === J_L };
  if (/[0-9]/.test(ch)) {
    const digits = s.match(/[0-9]+$/)[0];
    if (ch === "0" && /[1-9]/.test(digits)) return { jong: true, rieul: false }; // 십·백·천·만
    return { jong: "013678".includes(ch), rieul: "178".includes(ch) }; // 영·일·삼·육·칠·팔
  }
  return null;
}

// 바뀐 말 바로 뒤의 조사를 받침에 맞춘다: WSJ는 → 월스트리트저널은, GPU을 → 지피유를
const PARTICLE = "(?:(으로부터|로부터|으로서|로서|으로써|로써|으로|로|은|는|이|가|을|를|과|와)(?![가-힣]))?";
function withParticle(rep, p) {
  if (!p) return rep;
  const s = lastSound(rep);
  if (!s) return rep + p;
  const pick = (a, b) => (s.jong ? a : b);
  switch (p) {
    case "은": case "는": return rep + pick("은", "는");
    case "이": case "가": return rep + pick("이", "가");
    case "을": case "를": return rep + pick("을", "를");
    case "과": case "와": return rep + pick("과", "와");
    default: { // 으로/로(+서·써·부터): ㄹ 받침은 '로'
      const tail = p.replace(/^으?로/, "");
      return rep + (s.jong && !s.rieul ? "으로" : "로") + tail;
    }
  }
}

// 와/과: 앞 글자 받침으로 고른다. 영문은 '와'.
function wa(prev) {
  const s = lastSound(prev || "");
  return s?.jong ? "과" : "와";
}

const spell = (m) => [...m].map((c) => LETTERS[c] || c).join("");

// 12345678 → "1234만 5678"처럼 만·억·조 단위로 끊어 읽기 쉽게
export function koreanNumber(n) {
  if (!Number.isFinite(n)) return String(n);
  if (n < 10000) return String(Math.round(n * 100) / 100);
  const units = [["조", 1e12], ["억", 1e8], ["만", 1e4]];
  let rest = Math.round(n);
  const parts = [];
  for (const [u, v] of units) {
    const q = Math.floor(rest / v);
    if (q > 0) { parts.push(`${q}${u}`); rest -= q * v; }
  }
  if (rest > 0) parts.push(String(rest));
  return parts.join(" ");
}

const SCALE = { K: 1e3, k: 1e3, M: 1e6, B: 1e9, T: 1e12 };
const num = (s) => Number(s.replace(/,/g, ""));

// 숫자 뒤 단위: 16GB → 16기가바이트, 3nm → 3나노, 585bp → 585베이시스포인트
const UNITS = {
  PB: "페타바이트", TB: "테라바이트", GB: "기가바이트", MB: "메가바이트", KB: "킬로바이트",
  PiB: "페비바이트", TiB: "테비바이트", GiB: "기비바이트", MiB: "메비바이트", KiB: "키비바이트",
  TWh: "테라와트시", GWh: "기가와트시", MWh: "메가와트시", kWh: "킬로와트시",
  GW: "기가와트", MW: "메가와트", kW: "킬로와트", W: "와트",
  THz: "테라헤르츠", GHz: "기가헤르츠", MHz: "메가헤르츠", kHz: "킬로헤르츠", Hz: "헤르츠",
  Tbps: "테라비피에스", Gbps: "기가비피에스", Mbps: "메가비피에스",
  EFLOPS: "엑사플롭스", PFLOPS: "페타플롭스", TFLOPS: "테라플롭스",
  nm: "나노", mm: "밀리미터", cm: "센티미터", km: "킬로미터", ms: "밀리초", μs: "마이크로초",
  kg: "킬로그램", mAh: "밀리암페어시", bp: "베이시스포인트", bps: "베이시스포인트", p: "피",
};
const UNIT_RE = new RegExp(`(\\d)(\\s?)(${Object.keys(UNITS).sort((a, b) => b.length - a.length).join("|")})(?![A-Za-z0-9])${PARTICLE}`, "g");

function numbersAndUnits(t) {
  // 1e26 → 10의 26제곱
  t = t.replace(/\b(\d+(?:\.\d+)?)e(\d+)\b/g, (_, m, e) => (m === "1" ? `10의 ${e}제곱` : `${m} 곱하기 10의 ${e}제곱`));
  // $1.2B, $500M, $30 → 12억 달러, 5억 달러, 30달러
  t = t.replace(new RegExp(`\\$\\s?(\\d[\\d,]*(?:\\.\\d+)?)\\s?([KMBT])?(?![A-Za-z])${PARTICLE}`, "g"),
    (_, v, s, p) => withParticle(`${koreanNumber(num(v) * (s ? SCALE[s] : 1))}${s ? " " : ""}달러`, p));
  // 4K·8K 해상도는 수로 바꾸지 않는다
  t = t.replace(/(?<![\d.,$])([48])K(?=\s?(?:영상|해상도|화질|모니터|디스플레이|TV|카메라|HDR|[,.)]|$))/g, "$1케이");
  // 2.74T, 450M, 33.7k 같은 홀로 선 큰 수(모델 이름 안의 35B 등은 앞이 글자·하이픈이라 건드리지 않음)
  t = t.replace(/(^|[\s(,])(\d[\d,]*(?:\.\d+)?)([KMBTk])(?![A-Za-z0-9])/g, (_, p, v, s) => `${p}${koreanNumber(num(v) * SCALE[s])}`);
  // 1,589 tok/s → 초당 1,589토큰, 60fps → 초당 60프레임
  t = t.replace(/(\d[\d,.]*)\s?tok(?:ens)?\/s\b/gi, "초당 $1토큰").replace(/토큰를/g, "토큰을");
  t = t.replace(/(\d[\d,.]*)\s?fps\b/gi, "초당 $1프레임");
  // 한 글자 단위(p, W)는 숫자에 붙어 있을 때만: 720p, 700W
  t = t.replace(UNIT_RE, (m, d, sp, u, p) => (sp && u.length === 1 ? m : withParticle(`${d}${UNITS[u]}`, p)));
  t = t.replace(new RegExp(`(\\d)\\s?%${PARTICLE}`, "g"), (_, d, p) => withParticle(`${d}퍼센트`, p));
  t = t.replace(/(\d)\s?(?:x|×)(?![A-Za-z])/g, "$1배");
  t = t.replace(/(\d)\s?[~∼〜]\s?(\d)/g, "$1에서 $2");
  t = t.replace(/(^|[\s(,])[-−](\d)/g, "$1마이너스 $2");
  // Q3 → 3분기, v1.0.1 → 버전 1.0.1
  t = t.replace(/(?<![A-Za-z0-9])Q([1-4])(?![A-Za-z0-9])/g, "$1분기");
  t = t.replace(/(?<![A-Za-z0-9])v(\d+(?:\.\d+)*)(?![A-Za-z])/g, "버전 $1");
  return t;
}

function parentheses(t) {
  // 영문·숫자만 든 괄호(약어 풀이 등)는 읽지 않는다. 한국어 괄호는 쉼표로 풀어 읽는다.
  // 괄호 바로 뒤에 조사가 붙으면(…지연(마감 17:30)과) 괄호를 빼야 문장이 산다.
  return t.replace(/\s?[(（]([^()（）]*)[)）](?=([가-힣]?))/g, (_, inner, next) => {
    const s = inner.trim();
    if (!s || !/[가-힣]/.test(s) || next) return "";
    return `, ${s},`;
  });
}

function replaceWords(t, list, flags) {
  for (const [k, v] of list) {
    t = t.replace(new RegExp(`(?<![A-Za-z])${esc(k)}(?![A-Za-z])${PARTICLE}`, flags), (_, p) => withParticle(v, p));
  }
  return t;
}

const LATIN = "(?<![A-Za-z])";
function pronounce(t) {
  // 1) 이름·약어 사전(대소문자 그대로) 2) 일반 영어 단어(대소문자 무시)
  t = replaceWords(t, CASED, "g");
  t = replaceWords(t, COMMON, "gi");
  // 3) 사전에 없는 영문 약어는 한 글자씩
  const rule = (re, f) => { t = t.replace(new RegExp(re + PARTICLE, "g"), (...m) => withParticle(f(...m), m[m.length - 3])); };
  // 복수형: GPUs → 지피유, CEOs → 최고경영자
  rule(`${LATIN}([A-Z]{2,5})s(?![A-Za-z])`, (_, a) => ACRONYMS[a] || spell(a));
  // 글자+숫자 코드: H100 → 에이치100, GB300 → 지비300, NVL72 → 엔브이엘72
  rule(`${LATIN}([A-Z]{1,5})(?=\\d)`, (_, a) => spell(a));
  // 숫자+글자: 3D → 3디, 35B → 35비, A3B → 에이3비
  // (AutoG2P처럼 영문 단어 안의 숫자 뒤는 건드리지 않는다)
  rule(`(?<=(?:^|[^A-Za-z0-9.])\\d+(?:\\.\\d+)?)([A-Z]{1,3})(?![A-Za-z])`, (_, a) => spell(a));
  // 대문자 약어(2~5자): NPU → 엔피유
  rule(`${LATIN}([A-Z]{2,5})(?![A-Za-z])`, (_, a) => spell(a));
  // 홀로 선 대문자 한 글자: X → 엑스, 시리즈 A → 시리즈 에이
  rule(`(?<![A-Za-z0-9.])([A-Z])(?![A-Za-z0-9])`, (_, a) => spell(a));
  return t;
}

// 문장 끝 '~다.'를 '~습니다/ㅂ니다'로. 확신이 낮은 경우는 명사+이다로 본다.
const B_STEMS = new Set(["이", "하", "니", "르", "크", "쁘", "프", "싸", "짜", "쓰", "세", "되"]);
// '다'로 끝나는 명사(높임 바꾸기 제외)
const NOUN_DA = new Set(["캐나다", "바다", "판다", "아이다호", "플로리다", "네바다", "우간다", "르완다", "아젠다", "어젠다", "프로파간다"]);
function formalEnding(sentence) {
  const last = sentence.replace(/[.!?]$/, "").split(/\s+/).pop() || "";
  if (NOUN_DA.has(last.replace(/[^가-힣]/g, ""))) return sentence;
  return sentence.replace(/([가-힣]{1,2})다([.!?]?)$/u, (m, pre, p) => {
    if (pre.endsWith("는")) return `${pre.slice(0, -1)}습니다${p}`;
    const head = pre.slice(0, -1);
    const ch = pre.slice(-1);
    const j = jong(ch);
    if (j === J_N || j === J_L) return `${head}${withJong(ch, J_B)}니다${p}`; // 한다→합니다, 길다→깁니다
    if (j !== 0) return `${pre}습니다${p}`; // 했다→했습니다, 많다→많습니다
    if (B_STEMS.has(ch)) return `${head}${withJong(ch, J_B)}니다${p}`; // 이다→입니다, 빠르다→빠릅니다
    return `${pre}입니다${p}`; // 결과다→결과입니다
  });
}

export function formalize(text) {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => formalEnding(s.trim()))
    .join(" ");
}

function symbols(t, { headline = false } = {}) {
  t = t.replace(/#([^\s#]+)/g, "$1");
  t = t.replace(/[“”"「」『』《》〈〉]/g, "").replace(/[‘’']/g, "");
  // 제목의 ' — '는 문장 나눔. 본문은 앞이 '~다'면 문장 나눔, 아니면 쉼표
  t = t.replace(/(.)\s*[—―;；]\s*/g, (_, a) => (headline || a === "다" ? `${a}. ` : `${a}, `));
  t = t.replace(/(\S)\s?\+\s(?=\S)/g, (_, a) => `${a}${wa(a)} `);
  t = t.replace(/\s?=\s?/g, " 이퀄 ");
  t = t.replace(/\.md\b/g, " 엠디");
  // 붙은 en dash(A–B)는 'A와 B'
  t = t.replace(/(\S)\s?[–]\s?(?=\S)/g, (_, a) => `${a}${wa(a)} `);
  t = t.replace(/\s?(?:→|->|⇒)\s?/g, "에서 ");
  t = t.replace(/[·・]/g, ", ");
  t = t.replace(/…|\.\.\./g, ", ");
  t = t.replace(/\s?&\s?/g, " 앤드 ");
  t = t.replace(/(?<=[A-Za-z가-힣])\/(?=[A-Za-z가-힣])/g, ", ");
  t = t.replace(/\bvs\.?\s/gi, "대 ");
  // 모델 이름의 하이픈은 띄어 읽기: 큐웬4-35B → 큐웬4 35B
  t = t.replace(/(?<=[A-Za-z0-9가-힣])-(?=[A-Za-z0-9가-힣])/g, " ");
  t = t.replace(/[*_|<>{}\[\]]/g, "");
  t = t.replace(/:\s/g, ", ");
  return t;
}

function tidy(t) {
  return t
    .replace(/\s+/g, " ")
    .replace(/\s+([,.!?])/g, "$1")
    .replace(/,\s*,+/g, ",")
    .replace(/,\s*\./g, ".")
    .replace(/\.\s*,/g, ".")
    .replace(/\.{2,}/g, ".")
    .replace(/^[,\s]+|[,\s]+$/g, "")
    .trim();
}

export function speakable(text, opts = {}) {
  if (!text) return "";
  let t = String(text);
  // URL·SNS 계정은 읽지 않는다(이름 사전보다 먼저: @Build가 '@빌드'로 남지 않게)
  t = t.replace(/https?:\/\/\S+|www\.\S+/g, "");
  t = t.replace(/(^|\s)@[A-Za-z0-9_]+/g, "$1");
  t = parentheses(t);
  t = numbersAndUnits(t);
  t = pronounce(t);
  t = symbols(t, opts);
  t = tidy(t);
  if (t && !/[.!?]$/.test(t)) t += ".";
  return formalize(t);
}

// 두 문장이 사실상 같은지(dek와 so_what이 같은 경우가 많다). 글자 2-gram 겹침으로 본다.
export function nearlySame(a, b) {
  const grams = (s) => {
    const x = s.replace(/\s+/g, "");
    const g = new Set();
    for (let i = 0; i < x.length - 1; i++) g.add(x.slice(i, i + 2));
    return g;
  };
  const A = grams(a), B = grams(b);
  if (!A.size || !B.size) return false;
  let inter = 0;
  for (const g of A) if (B.has(g)) inter++;
  return inter / Math.min(A.size, B.size) > 0.7;
}
