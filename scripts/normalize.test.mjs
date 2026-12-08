// 원고 다듬기 규칙 시험: node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { speakable } from "./normalize.mjs";

const cases = [
  // 일반 영어 단어 → 한국어
  ["vLLM day-0 지원", "브이엘엘엠 출시 당일 지원."],
  ["loss가 줄었다", "손실이 줄었습니다."],
  ["Google Ads 운영, Slack식 Build 협업", "구글 애즈 운영, 슬랙식 빌드 협업."],
  ["RTX 3060 Ti 한 장에서 scratch 학습", "알티엑스 3060 티아이 한 장에서 처음부터 학습."],
  // 약어: 관용 읽기·뜻 읽기·단어 읽기
  ["WER 인하", "단어 오류율 인하."],
  ["WSJ는 NATO와 KAIST를 다뤘다", "월스트리트저널은 나토와 카이스트를 다뤘습니다."],
  ["GPU·NPU·API·LLM", "지피유, 엔피유, 에이피아이, 엘엘엠."],
  ["GPUs 부족, HBM과 NAND", "지피유 부족, 에이치비엠과 낸드."],
  ["MoE와 LoRA, arXiv 논문", "엠오이와 로라, 아카이브 논문."],
  ["Z세대", "제트세대."],
  // 글자+숫자 코드, 숫자+단위
  ["GB300 NVL72와 H100", "지비300 엔브이엘72와 에이치100."],
  ["3D 모델, 4K 영상, 16GB 메모리", "3디 모델, 4케이 영상, 16기가바이트 메모리."],
  ["Q3 실적, v2.0.1 공개", "3분기 실적, 버전 2.0.1 공개."],
  ["585bp로, 3nm 공정, 5 fps", "585베이시스포인트로, 3나노 공정, 초당 5프레임."],
  ["별 33.7k", "별 3만 3700."],
  ["X에서 화제, 시리즈 A", "엑스에서 화제, 시리즈 에이."],
  ["AutoG2P, Qwen3-VL 8B", "AutoG2P, 큐웬3 브이엘 80억."],
  // 조사는 바뀐 말 받침에 맞춘다
  ["Tencent이 합류했다", "텐센트가 합류했습니다."],
  ["Bill Ackman이 비판", "빌 애크먼이 비판."],
  ["WSJ로 알려졌다", "월스트리트저널로 알려졌습니다."],
  ["$30을 냈다", "30달러를 냈습니다."],
  // 하이픈·계정
  ["Ling 3.2 flash, Decision-Fast", "링 3.2 플래시, Decision 패스트."],
  ["@Build 태그로 부른다", "태그로 부릅니다."],
  // 이미 있던 동작
  ["Nvidia, $1.2B 투자", "엔비디아, 12억 달러 투자."],
  ["SKT, 리벨리온 NPU 서버 도입", "에스케이텔레콤, 리벨리온 엔피유 서버 도입."],
];

for (const [input, want] of cases) {
  test(input, () => assert.equal(speakable(input), want));
}
