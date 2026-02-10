import { MAX_CHARS_PER_CHUNK } from "../types";

// Helper to remove invisible characters, soft hyphens, and normalize spaces
function cleanText(text: string): string {
  return text
    // Remove soft hyphens (\u00AD) and other invisible control chars
    .replace(/[\u00AD\u200B\u200C\u200D\u2060\uFEFF]/g, '')
    // Normalize various whitespace characters to standard space
    .replace(/[\u00A0\u1680\u180E\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
    // Remove control characters (except newlines/tabs)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .trim();
}

export function splitTextIntoChunks(text: string): string[] {
  const chunks: string[] = [];
  
  // Clean the text first
  const cleanedText = cleanText(text);

  // Normalize newlines
  const normalizedText = cleanedText.replace(/\r\n/g, '\n');
  
  // Split by sentence boundaries (loosely defined)
  // This regex looks for periods, exclamation marks, or question marks followed by whitespace.
  // We include the punctuation in the split result to re-attach it.
  const sentences = normalizedText.match(/[^.!?]+[.!?]+(\s+|$)|[^.!?]+$/g) || [normalizedText];

  let currentChunk = '';

  for (const sentence of sentences) {
    // If the sentence itself is empty or just whitespace after cleaning, skip it
    if (!sentence.trim()) continue;

    if ((currentChunk + sentence).length > MAX_CHARS_PER_CHUNK) {
      if (currentChunk.trim().length > 0) {
        chunks.push(currentChunk.trim());
        currentChunk = '';
      }
      
      // If a single sentence is too long (rare, but possible), hard split it
      if (sentence.length > MAX_CHARS_PER_CHUNK) {
        let remaining = sentence;
        while (remaining.length > 0) {
           // Take max chunk size or rest
           const slice = remaining.slice(0, MAX_CHARS_PER_CHUNK);
           // If we are forced to slice in middle, try to back off to last space if possible to avoid cutting words
           let splitIndex = slice.length;
           if (remaining.length > MAX_CHARS_PER_CHUNK) {
             const lastSpace = slice.lastIndexOf(' ');
             if (lastSpace > MAX_CHARS_PER_CHUNK * 0.8) { // Only back off if space is near end
               splitIndex = lastSpace;
             }
           }
           
           chunks.push(remaining.slice(0, splitIndex).trim());
           remaining = remaining.slice(splitIndex);
        }
      } else {
        currentChunk = sentence;
      }
    } else {
      currentChunk += sentence;
    }
  }

  if (currentChunk.trim().length > 0) {
    chunks.push(currentChunk.trim());
  }

  return chunks;
}