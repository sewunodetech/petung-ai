import "server-only";

export type TranscribeProvider = "groq" | "openrouter" | "deepgram" | "server";
export type Env = Record<string, string | undefined>;

export interface WhisperSegment {
  text?: unknown;
  no_speech_prob?: unknown;
  avg_logprob?: unknown;
  compression_ratio?: unknown;
}

export interface TranscriptionInput {
  audio: Blob;
  name: string;
  prompt: string;
  signal: AbortSignal;
}

export interface Transcript {
  text: string;
  segments?: WhisperSegment[];
}

export interface TranscriptionPort {
  provider: TranscribeProvider;
  transcribe(input: TranscriptionInput): Promise<Transcript>;
}

export class TranscriptionError extends Error {
  constructor(readonly status: number, readonly retryAfter?: string | null) {
    super(`Transcription failed (${status})`);
  }
}
