import { SAMPLE_RATE } from '../types';

// Convert Base64 string to Uint8Array
function base64ToUint8Array(base64: string): Uint8Array {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

// Convert raw PCM data (Float32) to AudioBuffer with Normalization
export async function decodeAudioData(
  base64Data: string,
  ctx: AudioContext
): Promise<AudioBuffer> {
  const rawBytes = base64ToUint8Array(base64Data);
  
  // Assuming 16-bit little-endian PCM from the model.
  const int16Data = new Int16Array(rawBytes.buffer);
  const float32Data = new Float32Array(int16Data.length);
  
  let maxPeak = 0;

  // Pass 1: Convert to Float and find Peak volume
  for (let i = 0; i < int16Data.length; i++) {
    const sample = int16Data[i] / 32768.0;
    float32Data[i] = sample;
    
    const abs = Math.abs(sample);
    if (abs > maxPeak) {
      maxPeak = abs;
    }
  }

  // Pass 2: Normalize if needed (prevent clipping/crackling)
  // If the peak is > 0.95 (close to distortion), we scale everything down.
  // Or if it's too quiet, we could boost it, but here we focus on preventing crackling.
  if (maxPeak > 0.95) {
    const scaleFactor = 0.95 / maxPeak;
    for (let i = 0; i < float32Data.length; i++) {
      float32Data[i] *= scaleFactor;
    }
  }

  const audioBuffer = ctx.createBuffer(1, float32Data.length, SAMPLE_RATE);
  audioBuffer.copyToChannel(float32Data, 0);
  
  return audioBuffer;
}

// Write WAV header for an AudioBuffer
export function audioBufferToWav(buffer: AudioBuffer): Blob {
  const numOfChan = buffer.numberOfChannels;
  const length = buffer.length * numOfChan * 2 + 44;
  const bufferArr = new ArrayBuffer(length);
  const view = new DataView(bufferArr);
  const channels = [];
  let sample;
  let offset = 0;
  let pos = 0;

  // write WAV container
  setUint32(0x46464952); // "RIFF"
  setUint32(length - 8); // file length - 8
  setUint32(0x45564157); // "WAVE"

  // write format chunk
  setUint32(0x20746d66); // "fmt " chunk
  setUint32(16); // length = 16
  setUint16(1); // PCM (uncompressed)
  setUint16(numOfChan);
  setUint32(buffer.sampleRate);
  setUint32(buffer.sampleRate * 2 * numOfChan); // avg. bytes/sec
  setUint16(numOfChan * 2); // block-align
  setUint16(16); // 16-bit (hardcoded in this encoder)

  // write data chunk
  setUint32(0x61746164); // "data" - chunk
  setUint32(length - pos - 4); // chunk length

  // write interleaved data
  for (let i = 0; i < buffer.numberOfChannels; i++)
    channels.push(buffer.getChannelData(i));

  while (pos < buffer.length) {
    for (let i = 0; i < numOfChan; i++) {
      // Hard clamp just in case, though normalization above should handle it
      sample = Math.max(-1, Math.min(1, channels[i][pos]));
      // scale to 16-bit signed int
      sample = (0.5 + sample < 0 ? sample * 32768 : sample * 32767) | 0;
      view.setInt16(44 + offset, sample, true);
      offset += 2;
    }
    pos++;
  }

  return new Blob([bufferArr], { type: 'audio/wav' });

  function setUint16(data: number) {
    view.setUint16(pos, data, true);
    pos += 2;
  }

  function setUint32(data: number) {
    view.setUint32(pos, data, true);
    pos += 4;
  }
}

// Merge multiple AudioBuffers into one
export function mergeAudioBuffers(buffers: AudioBuffer[], ctx: AudioContext): AudioBuffer {
  const totalLength = buffers.reduce((acc, b) => acc + b.length, 0);
  const numberOfChannels = 1; 
  const result = ctx.createBuffer(numberOfChannels, totalLength, SAMPLE_RATE);

  let offset = 0;
  for (const buf of buffers) {
    for (let i = 0; i < numberOfChannels; i++) {
      const channelData = buf.getChannelData(i < buf.numberOfChannels ? i : 0);
      result.copyToChannel(channelData, i, offset);
    }
    offset += buf.length;
  }
  return result;
}