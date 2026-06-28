import type { SecretStore } from '../secrets';

export type AudioFormat = 'webm' | 'mp3' | 'wav';

/**
 * Wraps the OpenAI Whisper transcription API.
 * Requires an 'openai' API key in SecretStore.
 */
export class VoiceTranscriber {
  constructor(private readonly secrets: SecretStore) {}

  async transcribe(audioBuffer: Buffer, format: AudioFormat = 'webm'): Promise<string> {
    const apiKey = await this.secrets.getApiKey('openai');
    if (!apiKey) {
      throw new Error('OpenAI API key required for voice. Settings → Providers.');
    }

    // Build multipart/form-data manually — no extra deps, works in Node 18+
    const boundary = `----VellumVoiceBoundary${Date.now().toString(36)}`;
    const mimeTypes: Record<AudioFormat, string> = {
      webm: 'audio/webm',
      mp3: 'audio/mpeg',
      wav: 'audio/wav'
    };
    const mime = mimeTypes[format];
    const filename = `audio.${format}`;

    const CRLF = '\r\n';
    const headerParts = [
      `--${boundary}${CRLF}`,
      `Content-Disposition: form-data; name="file"; filename="${filename}"${CRLF}`,
      `Content-Type: ${mime}${CRLF}`,
      CRLF
    ].join('');

    const modelPart = [
      `--${boundary}${CRLF}`,
      `Content-Disposition: form-data; name="model"${CRLF}`,
      CRLF,
      'whisper-1',
      CRLF
    ].join('');

    const closing = `--${boundary}--${CRLF}`;

    const body = Buffer.concat([
      Buffer.from(headerParts, 'utf-8'),
      audioBuffer,
      Buffer.from(CRLF + modelPart + closing, 'utf-8')
    ]);

    const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': `multipart/form-data; boundary=${boundary}`
      },
      body
    });

    if (!response.ok) {
      const text = await response.text().catch(() => response.statusText);
      throw new Error(`Whisper API error ${response.status}: ${text}`);
    }

    const json = (await response.json()) as { text?: string };
    if (!json.text) {
      throw new Error('Whisper returned an empty transcript.');
    }
    return json.text;
  }
}
