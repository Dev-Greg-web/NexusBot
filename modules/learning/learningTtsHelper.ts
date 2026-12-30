import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

const DEFAULT_PL_VOICE = 'pl-PL-ZofiaNeural';

export async function synthesizePolishMp3(text: string, voice = DEFAULT_PL_VOICE): Promise<Buffer> {
  const clean = text
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[#*_`~>\[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1200);
  if (!clean) throw new Error('Brak tekstu do odczytania.');

  const safeVoice = /^pl-PL-\w+Neural$/i.test(voice.trim()) ? voice.trim() : DEFAULT_PL_VOICE;
  const tts = new MsEdgeTTS();
  await tts.setMetadata(safeVoice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
  const { audioStream } = tts.toStream(clean);
  const chunks: Buffer[] = [];
  for await (const chunk of audioStream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const mp3 = Buffer.concat(chunks);
  if (mp3.length < 100) throw new Error('Edge TTS zwrócił pusty strumień audio.');
  return mp3;
}
