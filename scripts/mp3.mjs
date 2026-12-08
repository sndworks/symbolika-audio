// mp3 재생 길이(초)를 프레임 헤더를 세어 구한다(ffmpeg 없이). MPEG-1/2/2.5 Layer III.
const BITRATES = {
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0], // MPEG-1 L3
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0], // MPEG-2/2.5 L3
};
const RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

export function mp3Duration(buf) {
  let i = 0;
  // ID3v2 태그 건너뛰기
  if (buf.length > 10 && buf.toString("latin1", 0, 3) === "ID3") {
    const size = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
    i = 10 + size;
  }
  let seconds = 0;
  let frames = 0;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff || (buf[i + 1] & 0xe0) !== 0xe0) { i++; continue; }
    const ver = (buf[i + 1] >> 3) & 3; // 3=MPEG1, 2=MPEG2, 0=MPEG2.5
    const layer = (buf[i + 1] >> 1) & 3; // 1=Layer III
    const br = (buf[i + 2] >> 4) & 15;
    const sr = (buf[i + 2] >> 2) & 3;
    const pad = (buf[i + 2] >> 1) & 1;
    if (ver === 1 || layer !== 1 || br === 0 || br === 15 || sr === 3) { i++; continue; }
    const bitrate = BITRATES[ver === 3 ? 1 : 2][br] * 1000;
    const rate = RATES[ver][sr];
    const samples = ver === 3 ? 1152 : 576;
    const len = Math.floor(((samples / 8) * bitrate) / rate) + pad;
    if (len < 4) { i++; continue; }
    // Xing/Info 프레임(첫 프레임, 소리 없음)은 길이에 넣지 않는다
    const tag = buf.toString("latin1", i + 4, Math.min(i + len, buf.length));
    if (!(frames === 0 && /Xing|Info/.test(tag.slice(0, 64)))) seconds += samples / rate;
    frames++;
    i += len;
  }
  return seconds;
}
