// 화면용 문장을 "귀로 듣는 원고"로 바꾸는 규칙(LLM 없음).
// 순서가 중요하다: 괄호·URL 정리 → 숫자·단위 → 이름 읽기(사전) → 영문 약어 → 문장 끝 높임 → 기호 정리.
import { readFileSync } from "node:fs";

const PRON = JSON.parse(readFileSync(new URL("./pronunciations.json", import.meta.url), "utf8"));
// 긴 것부터 바꿔야 "Sam Altman"이 "Altman"보다 먼저 잡힌다
const PRON_KEYS = Object.keys(PRON.words).sort((a, b) => b.length - a.length);

const HANGUL0 = 0xac00;
const isHangul = (ch) => ch >= "가" && ch <= "힣";
const jong = (ch) => (ch.charCodeAt(0) - HANGUL0) % 28;
const withJong = (ch, j) => String.fromCharCode(ch.charCodeAt(0) - jong(ch) + j);
const J_N = 4, J_L = 8, J_B = 17;

// 와/과: 앞 글자 받침으로 고른다. 숫자는 읽는 소리(영·일·삼·육·칠·팔은 받침), 영문은 '와'.
function wa(prev) {
  if (prev && /[0-9]/.test(prev)) return "013678".includes(prev) ? "과" : "와";
  return prev && isHangul(prev) && jong(prev) !== 0 ? "과" : "와";
}

const LETTERS = {
  A: "에이", B: "비", C: "씨", D: "디", E: "이", F: "에프", G: "지", H: "에이치", I: "아이", J: "제이",
  K: "케이", L: "엘", M: "엠", N: "엔", O: "오", P: "피", Q: "큐", R: "알", S: "에스", T: "티",
  U: "유", V: "브이", W: "더블유", X: "엑스", Y: "와이", Z: "지",
};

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

function numbersAndUnits(t) {
  // 1e26 → 10의 26제곱
  t = t.replace(/\b(\d+(?:\.\d+)?)e(\d+)\b/g, (_, m, e) => (m === "1" ? `10의 ${e}제곱` : `${m} 곱하기 10의 ${e}제곱`));
  // $1.2B, $500M, $30 → 12억 달러, 5억 달러, 30달러
  t = t.replace(/\$\s?(\d[\d,]*(?:\.\d+)?)\s?([KMBT])?(?![A-Za-z])/g, (_, v, s) => `${koreanNumber(num(v) * (s ? SCALE[s] : 1))}${s ? " " : ""}달러`);
  // 2.74T, 450M 같은 홀로 선 큰 수(모델 이름 안의 35B 등은 앞이 글자·하이픈이라 건드리지 않음)
  t = t.replace(/(^|[\s(,])(\d[\d,]*(?:\.\d+)?)([KMBT])(?![A-Za-z0-9])/g, (_, p, v, s) => `${p}${koreanNumber(num(v) * SCALE[s])}`);
  // 1,589 tok/s → 초당 1,589토큰
  t = t.replace(/(\d[\d,.]*)\s?tok(?:ens)?\/s\b/gi, "초당 $1토큰").replace(/토큰를/g, "토큰을");
  t = t.replace(/(\d)\s?%/g, "$1퍼센트");
  t = t.replace(/(\d)\s?(?:x|×)(?![A-Za-z])/g, "$1배");
  t = t.replace(/(\d)\s?[~∼〜]\s?(\d)/g, "$1에서 $2");
  t = t.replace(/(^|[\s(,])[-−](\d)/g, "$1마이너스 $2");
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

function pronounce(t) {
  for (const k of PRON_KEYS) {
    const esc = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    t = t.replace(new RegExp(`(?<![A-Za-z])${esc}(?![A-Za-z])`, "g"), PRON.words[k]);
  }
  // 대문자 약어(2~5자)는 한 글자씩: NPU → 엔피유
  t = t.replace(/(?<![A-Za-z])([A-Z]{2,5})(?![A-Za-z])/g, (m) => [...m].map((c) => LETTERS[c]).join(""));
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
  t = t.replace(/https?:\/\/\S+|www\.\S+/g, "");
  t = t.replace(/(^|\s)@[A-Za-z0-9_]+/g, "$1");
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
  t = t.replace(/(?<=[A-Za-z0-9가-힣])-(?=[A-Za-z0-9])/g, " ");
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
