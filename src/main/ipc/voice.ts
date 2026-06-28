import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import { logger } from '../core/logger';
import type { VoiceTranscriber, AudioFormat } from '../voice/transcriber';

interface TranscribePayload {
  audioBase64: string;
  format: AudioFormat;
}

export function registerVoiceHandlers(transcriber: VoiceTranscriber): void {
  ipcMain.handle(IPC.Voice.Transcribe, async (_e, payload: TranscribePayload) => {
    const { audioBase64, format } = payload;
    const audioBuffer = Buffer.from(audioBase64, 'base64');
    try {
      return await transcriber.transcribe(audioBuffer, format ?? 'webm');
    } catch (err) {
      logger.error('Voice transcription failed:', err);
      // Re-throw so the renderer can surface the message in a toast.
      throw err;
    }
  });
}
