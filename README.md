# symbolika-audio

Symbolika 앱 "오늘 브리핑 듣기" 1단계 실험용 mp3. 하루 1번 GitHub Actions가 공개 피드로 원고를 만들고, ElevenLabs로 mp3를 만들어 GitHub Pages에 올린다.

- 형식: 앵커 낭독형(한 목소리). 모델 `eleven_multilingual_v2`, 목소리 Jiyoung.
- 범위: 오늘의 핵심 7개(`today.json`의 `must_read` 앞 7개, 앱의 "오늘의 핵심 N" 기본값과 같다).
- 원고: 기사마다 제목, 한 줄 요약(dek), 왜 중요한가(so_what, dek와 거의 같으면 뺌). 여는 말과 맺는 말을 붙인다. LLM 없이 규칙으로만 다듬는다(`scripts/normalize.mjs`, 이름 읽기 사전 `scripts/pronunciations.json`). 인용된 SNS 원문은 읽지 않는다.
- 영어 읽기: `scripts/pronunciations.json`의 `words`(회사·제품·사람·매체 이름, 대소문자 그대로) → `acronyms`(단어처럼 읽는 약어 NATO 나토, 뜻으로 읽는 약어 WSJ 월스트리트저널) → `common`(일반 영어 단어, 대소문자 무시, loss 손실·day-0 출시 당일) 순서로 바꾼다. 사전에 없는 대문자 약어와 글자+숫자 코드는 한 글자씩(GPU 지피유, H100 에이치100), 숫자 뒤 단위는 한국어로(16GB 16기가바이트, Q3 3분기). 바꾼 말 뒤 조사는 받침에 맞춰 고친다(WSJ는 → 월스트리트저널은). 사전에 없는 영어 이름은 그대로 두어 음성 엔진이 읽는다. 새 이름은 사전에 한 줄씩 더한다.

## 앱이 읽을 주소

| 주소 | 내용 |
|---|---|
| `briefing/latest.json` | 가장 최근 브리핑 |
| `briefing/YYYY-MM-DD.mp3` | 그날 음성 |
| `briefing/YYYY-MM-DD.json` | 그날 메타데이터 |
| `briefing/index.json` | 남아 있는 목록(14일) |

기준 주소: `https://sndworks.github.io/symbolika-audio/`

`latest.json` 필드:

- `brief_date`: 피드의 `brief_date`(KST 날짜). **앱은 이 값이 지금 받은 `today.json`의 `brief_date`와 같을 때만 "오늘 브리핑 듣기"를 보여 준다.** 그날 생성에 실패하면 `latest.json`은 전날 것으로 남으므로, 날짜를 비교하지 않으면 지난 브리핑을 오늘 것처럼 틀게 된다.
- `briefing_id`: `날짜-기사id해시8자`. 같은 값이면 같은 브리핑.
- `audio_url`, `audio_bytes`, `duration_seconds`
- `items[]`: `index`, `article_id`, `slug`, `url`, `headline`(원문 제목), `start_seconds`, `end_seconds`(그 기사를 읽는 구간)
- `outro_start_seconds`, `characters`(음성으로 만든 글자 수), `script`(실제로 읽은 원고), `voice`, `ai_voice_notice`, `feed.generated_at`

## 동작 규칙

- 예약 실행: 매일 07:10 KST(`cron: 10 22 * * *` UTC). 피드는 20분마다 다시 만들어지고 `brief_date`는 KST 자정에 바뀐다. GitHub 예약 실행은 몇 분에서 수십 분 늦을 수 있다.
- 수동 실행: Actions → "오늘 브리핑 mp3" → Run workflow. `force`(오늘 것을 다시 만들기), `dry_run`(원고만 보기, 비용 없음).
- 피드는 실행마다 1번만 받는다(실패 시 1분 뒤 1번 더).
- 다시 만들지 않는 경우: 같은 `briefing_id`가 이미 있음. 또는 오늘 날짜 브리핑이 이미 있음(기사 구성이 바뀌어도 하루 1번, `force`일 때만 교체).
- 피드 `brief_date`가 오늘(KST)이 아니면 만들지 않는다.
- 하루 글자 상한 3,000자(`MAX_CHARS_PER_DAY`). 원고가 넘으면 뒤 기사부터 '왜 중요할까요'를 빼고, 그래도 넘으면 뒤 기사를 뺀다. 같은 날 여러 번 만들면 합계로 센다(`briefing/usage.json`).
- 생성 실패: 그날 mp3·json을 만들지 않고 `latest.json`도 바꾸지 않는다. 워크플로가 실패로 끝나 저장소 관리자에게 메일이 간다.
- 보관: mp3·json은 최근 14일치만 남긴다. `gh-pages` 브랜치는 매번 커밋 하나로 덮어써 mp3가 git 이력에 쌓이지 않는다.

## 비밀값

- `ELEVENLABS_API_KEY`: 저장소 Actions secret. 코드·로그에 출력하지 않는다.

## 로컬 시험

```sh
# 원고 다듬기 규칙 시험
node --test
# 원고만 보기(비용 없음, 피드 1번 받음)
node scripts/build-briefing.mjs --site /tmp/site --dry-run
# 저장해 둔 피드 파일과 가짜 mp3로 전체 흐름 시험(ElevenLabs 호출 없음)
FAKE_TTS_MP3=sample.mp3 node scripts/build-briefing.mjs --site /tmp/site --feed-file today.json
```
