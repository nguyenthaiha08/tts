export interface TtsChunk {
  id: string;
  index: number;
  text: string;
  status: 'pending' | 'generating' | 'success' | 'error';
  audioBlob: Blob | null;
  duration: number; // in seconds
  errorMessage?: string;
  selected: boolean; // For batch operations
  isTextVisible: boolean; // Toggle text view
  usedApiKey?: string; // The API key used for this specific chunk
  originFilename: string; // The name of the uploaded file without extension
}

export enum VoiceName {
  Puck = 'Puck',
  Charon = 'Charon',
  Kore = 'Kore',
  Fenrir = 'Fenrir',
  Zephyr = 'Zephyr',
}

export interface VoiceConfig {
  name: VoiceName;
  gender: 'Male' | 'Female';
}

export const AVAILABLE_VOICES: VoiceConfig[] = [
  { name: VoiceName.Puck, gender: 'Male' },
  { name: VoiceName.Charon, gender: 'Male' },
  { name: VoiceName.Kore, gender: 'Female' },
  { name: VoiceName.Fenrir, gender: 'Male' },
  { name: VoiceName.Zephyr, gender: 'Female' },
];

export const MAX_CHARS_PER_CHUNK = 1500;
export const SAMPLE_RATE = 24000;