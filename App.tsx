import React, { useState, useRef, useEffect } from 'react';
import { GoogleGenAI, Modality } from '@google/genai';
import { 
  Upload, FileText, Play, Pause, RefreshCw, Trash2, 
  Download, Settings2, Sparkles, AlertCircle, 
  CheckCircle2, Loader2, Merge, Eye, EyeOff, Square, CheckSquare,
  Clock, Dices, Layers, Key, Edit3, Zap, Archive, Hourglass, Timer,
  PauseCircle
} from 'lucide-react';

import { TtsChunk, VoiceName, SAMPLE_RATE } from './types';
import { splitTextIntoChunks } from './utils/textUtils';
import { decodeAudioData, audioBufferToWav, mergeAudioBuffers } from './utils/audioUtils';
import { ApiKeyModal } from './components/ApiKeyModal';
import { VoiceSelector } from './components/VoiceSelector';

function App() {
  // Store raw string for UI in modal
  const [rawApiKeyInput, setRawApiKeyInput] = useState<string>(() => localStorage.getItem('gemini_api_keys_raw') || '');
  // Store parsed keys array
  const [apiKeys, setApiKeys] = useState<string[]>([]);
  // Current index (visual only for single generation)
  const [currentKeyIndex, setCurrentKeyIndex] = useState<number>(0);
  
  // Refs for access inside async loops/closures
  const apiKeysRef = useRef<string[]>([]);
  const currentKeyIndexRef = useRef<number>(0);
  
  // CRITICAL: Ref to track current chunks state instantly inside async loops
  const chunksRef = useRef<TtsChunk[]>([]);
  
  // CONTROL REF: To pause/stop the batch process instantly
  const isBatchActiveRef = useRef(false);

  const [showApiKeyModal, setShowApiKeyModal] = useState(false);
  
  const [chunks, setChunks] = useState<TtsChunk[]>([]);
  const [selectedVoice, setSelectedVoice] = useState<VoiceName>(VoiceName.Kore);
  const [globalPrompt, setGlobalPrompt] = useState<string>('');
  const [seed, setSeed] = useState<number>(42);
  // Store the last uploaded filename to use as the default merge name
  const [projectName, setProjectName] = useState<string>('merged_audio');
  
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  
  // Batch processing states
  const [isBatchGenerating, setIsBatchGenerating] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{
    current: number, 
    total: number, 
    activeThreads: number,
    standbyKeys: number,
    cooldownKeys: number,
    penaltyKeys: number,
    deadKeys: number,
    status: string
  } | null>(null);
  
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  // Initialize keys on load
  useEffect(() => {
    const savedRaw = localStorage.getItem('gemini_api_keys_raw');
    // Backward compatibility check: check for old single key key
    const oldSingleKey = localStorage.getItem('gemini_api_key');
    
    let initialRaw = '';
    if (savedRaw) {
      initialRaw = savedRaw;
    } else if (oldSingleKey) {
      initialRaw = oldSingleKey;
    }

    if (initialRaw) {
      setRawApiKeyInput(initialRaw);
      const parsed = parseKeys(initialRaw);
      setApiKeys(parsed);
      apiKeysRef.current = parsed;
    } else {
      setShowApiKeyModal(true);
    }
  }, []);

  // Sync chunks state to Ref
  useEffect(() => {
    chunksRef.current = chunks;
  }, [chunks]);

  const parseKeys = (input: string): string[] => {
    if (!input) return [];
    // Robust parsing: split by newline, comma, or space
    return input.split(/[\n,\s]+/).map(k => k.trim()).filter(k => k.length > 0);
  };

  const getAudioContext = () => {
    if (!audioCtxRef.current) {
      audioCtxRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({
        sampleRate: SAMPLE_RATE
      });
    }
    return audioCtxRef.current;
  };

  const handleApiKeySave = (rawInput: string) => {
    setRawApiKeyInput(rawInput);
    localStorage.setItem('gemini_api_keys_raw', rawInput);
    
    const parsed = parseKeys(rawInput);
    setApiKeys(parsed);
    apiKeysRef.current = parsed;
    
    // Reset index on new save
    setCurrentKeyIndex(0);
    currentKeyIndexRef.current = 0;
    
    setShowApiKeyModal(false);
  };

  const maskKey = (key?: string) => {
    if (!key || key.length < 12) return '...';
    return `${key.substring(0, 4)}...${key.substring(key.length - 6)}`;
  };

  const processFileContent = (text: string, filename: string) => {
    if (text) {
      // Remove extension from filename for display
      const nameWithoutExt = filename.replace(/\.[^/.]+$/, "");
      setProjectName(nameWithoutExt);

      const textChunks = splitTextIntoChunks(text);
      const newChunks: TtsChunk[] = textChunks.map((chunkText, idx) => ({
        id: crypto.randomUUID(),
        index: chunks.length + idx + 1, // Continue numbering
        text: chunkText,
        status: 'pending',
        audioBlob: null,
        duration: 0,
        selected: true,
        isTextVisible: false,
        originFilename: nameWithoutExt
      }));
      setChunks(prev => [...prev, ...newChunks]);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      processFileContent(event.target?.result as string, file.name);
    };
    reader.readAsText(file);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Drag and Drop Handlers
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('text/')) {
       const reader = new FileReader();
       reader.onload = (event) => {
         processFileContent(event.target?.result as string, file.name);
       };
       reader.readAsText(file);
    } else if (file) {
      alert("Please upload a valid text file (.txt)");
    }
  };

  const toggleSelection = (id: string) => {
    setChunks(prev => prev.map(c => {
      if (c.id !== id) return c;
      // Disable toggling if already successful
      if (c.status === 'success') return c;
      return { ...c, selected: !c.selected };
    }));
  };

  const toggleTextVisibility = (id: string) => {
    setChunks(prev => prev.map(c => c.id === id ? { ...c, isTextVisible: !c.isTextVisible } : c));
  };

  const updateChunkText = (id: string, newText: string) => {
    setChunks(prev => prev.map(c => {
      if (c.id === id) {
        // If text is changed and status was success, reset it to pending because audio is now stale
        const isChanged = c.text !== newText;
        return {
            ...c,
            text: newText,
            status: isChanged && c.status === 'success' ? 'pending' : c.status,
            audioBlob: isChanged && c.status === 'success' ? null : c.audioBlob,
            duration: isChanged && c.status === 'success' ? 0 : c.duration,
        };
      }
      return c;
    }));
  };

  const toggleSelectAll = () => {
    // Only verify "all selected" state against pending chunks
    const pendingChunks = chunks.filter(c => c.status !== 'success');
    const allPendingSelected = pendingChunks.length > 0 && pendingChunks.every(c => c.selected);
    
    setChunks(prev => prev.map(c => {
      // If success, force unselected (or keep false)
      if (c.status === 'success') return { ...c, selected: false };
      // Otherwise toggle based on the pending group state
      return { ...c, selected: !allPendingSelected };
    }));
  };

  // Modified to accept an optional specific Key override
  const generateAudio = async (chunkId: string, throwOnError = false, retryAttempt = 0, overrideKey?: string): Promise<boolean> => {
    // Check ref directly for latest keys
    if (apiKeysRef.current.length === 0) {
      setShowApiKeyModal(true);
      return false;
    }

    // Determine which key to use
    let activeKey: string;
    
    if (overrideKey) {
        activeKey = overrideKey;
    } else {
        // Fallback to global index if no specific key provided (legacy single generate)
        let keyIndex = currentKeyIndexRef.current;
        if (keyIndex >= apiKeysRef.current.length) {
            keyIndex = 0;
            currentKeyIndexRef.current = 0;
            setCurrentKeyIndex(0);
        }
        activeKey = apiKeysRef.current[keyIndex];
    }

    const chunk = chunksRef.current.find(c => c.id === chunkId);
    if (!chunk) return false;

    // Update status to generating
    setChunks(prev => prev.map(c => c.id === chunkId ? { 
      ...c, 
      status: 'generating', 
      errorMessage: retryAttempt > 0 ? `Retry (${retryAttempt}) with ${maskKey(activeKey)}` : undefined,
      usedApiKey: activeKey 
    } : c));

    try {
      const ai = new GoogleGenAI({ apiKey: activeKey });
      
      // CACHE BUSTING: If retrying (attempt > 0), append a space to the text to force new generation
      let textToGen = chunk.text;
      if (retryAttempt > 0) {
        textToGen = textToGen + " ".repeat(retryAttempt); 
      }

      // Add Global prompt if exists
      const finalPrompt = globalPrompt ? `Style: ${globalPrompt}. Text: ${textToGen}` : textToGen;

      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash-preview-tts',
        contents: [{
            parts: [{ text: finalPrompt }]
        }],
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: selectedVoice }
            }
          },
          seed: seed 
        }
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      
      if (!base64Audio) {
        throw new Error('No audio data received from Gemini.');
      }

      const ctx = getAudioContext();
      const audioBuffer = await decodeAudioData(base64Audio, ctx);
      const wavBlob = audioBufferToWav(audioBuffer);

      setChunks(prev => prev.map(c => c.id === chunkId ? {
        ...c,
        status: 'success',
        audioBlob: wavBlob,
        duration: audioBuffer.duration,
        selected: false, // Auto unselect on success
        usedApiKey: activeKey,
        errorMessage: undefined // Clear any previous error messages
      } : c));
      
      return true;

    } catch (error: any) {
      console.error(error);
      
      let errMsg = error.message || "Unknown error";
      
      try {
        if (typeof errMsg === 'string' && errMsg.trim().startsWith('{')) {
           const parsed = JSON.parse(errMsg);
           if (parsed.error) {
              errMsg = parsed.error.message || parsed.error.status || `Error ${parsed.error.code}`;
           }
        }
      } catch (e) {
        // parsing failed
      }

      // Normalize Error Messages
      if (errMsg.includes('429') || errMsg.includes('RESOURCE_EXHAUSTED')) errMsg = "Quota exceeded (429)";
      else if (errMsg.includes('503')) errMsg = "Server overloaded (503)";
      else if (errMsg.includes('500') || errMsg.includes('INTERNAL')) errMsg = "Internal Error (500)";
      else if (errMsg.includes('API_KEY') || errMsg.includes('403') || errMsg.includes('PERMISSION_DENIED')) errMsg = "Invalid API Key (403)";
      else if (errMsg.includes('400') || errMsg.includes('INVALID_ARGUMENT')) errMsg = "Bad Request (400)";
      else if (errMsg.includes('SAFETY')) errMsg = "Safety filter triggered";
      
      setChunks(prev => prev.map(c => c.id === chunkId ? {
        ...c,
        status: 'error',
        errorMessage: errMsg,
        usedApiKey: activeKey 
      } : c));

      // CRITICAL: We MUST throw the error back to the caller if requested, 
      // so the worker knows to rotate keys.
      if (throwOnError) {
        throw new Error(errMsg); 
      }
      return false;
    }
  };

  const playAudio = (chunk: TtsChunk) => {
    if (!chunk.audioBlob) return;

    if (playingId === chunk.id && audioRef.current) {
      audioRef.current.pause();
      setPlayingId(null);
      return;
    }

    if (audioRef.current) {
      audioRef.current.pause();
    }

    const url = URL.createObjectURL(chunk.audioBlob);
    const audio = new Audio(url);
    audioRef.current = audio;
    
    audio.onended = () => {
      setPlayingId(null);
      URL.revokeObjectURL(url);
    };
    
    audio.play();
    setPlayingId(chunk.id);
  };

  const downloadAudio = (chunk: TtsChunk) => {
    if (!chunk.audioBlob) return;
    const url = URL.createObjectURL(chunk.audioBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${chunk.originFilename} - ${chunk.index}.wav`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const deleteChunk = (id: string) => {
    if (playingId === id && audioRef.current) {
      audioRef.current.pause();
      setPlayingId(null);
    }
    setChunks(prev => prev.filter(c => c.id !== id));
  };

  const clearAll = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      setPlayingId(null);
    }
    setChunks([]);
    setProjectName('merged_audio');
  };

  const mergeAll = async () => {
    const readyChunks = chunks.filter(c => c.status === 'success' && c.audioBlob);
    if (readyChunks.length === 0) return;

    try {
      const ctx = getAudioContext();
      const buffers: AudioBuffer[] = [];

      for (const chunk of readyChunks) {
        if (chunk.audioBlob) {
          const arrayBuffer = await chunk.audioBlob.arrayBuffer();
          const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
          buffers.push(audioBuffer);
        }
      }

      const mergedBuffer = mergeAudioBuffers(buffers, ctx);
      const mergedBlob = audioBufferToWav(mergedBuffer);
      
      const url = URL.createObjectURL(mergedBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${projectName}.wav`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error("Merge failed", e);
      alert("Failed to merge audio files.");
    }
  };

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

  const stopBatch = () => {
    isBatchActiveRef.current = false;
    // We don't immediately set isBatchGenerating to false here,
    // we let the scheduler gracefully exit and update the status
    if (batchProgress) {
        setBatchProgress(prev => prev ? { ...prev, status: 'Stopping...' } : null);
    }
  };

  // --- SCHEDULER & RESOURCE POOL PATTERN ---
  const generateSelected = async () => {
    if (isBatchGenerating) return;
    
    // 1. Identify work (The Task Queue)
    const selectedChunks = chunks.filter(c => c.selected && c.status !== 'success');
    if (selectedChunks.length === 0) return;

    // 2. Identify Resources (The Key Pool)
    const allKeys = [...apiKeysRef.current];
    if (allKeys.length === 0) {
        setShowApiKeyModal(true);
        return;
    }

    // ENABLE THE BATCH
    isBatchActiveRef.current = true;
    setIsBatchGenerating(true);

    // Refs to manage state across async closures without stale data
    // The Queue contains Chunk IDs
    const queueRef = { current: selectedChunks.map(c => c.id) };
    // The Pool contains available API Keys
    const keyPoolRef = { current: allKeys };
    // Track keys currently in cooldown/penalty (preventing deadlock false positive)
    const activeCooldownsRef = { current: 0 };
    
    // Stats
    const stats = {
        total: selectedChunks.length,
        completed: 0,
        activeThreads: 0,
        deadKeys: 0
    };
    
    // Track non-critical failures for retries
    const chunkFailures = new Map<string, number>();

    // Helper to update UI safely
    const updateUI = () => {
        // Calculate status string
        let status = 'Processing...';
        if (!isBatchActiveRef.current) {
             status = 'Stopping...';
        } else if (stats.activeThreads === 0 && activeCooldownsRef.current > 0) {
            status = `Paused: Cooling down ${activeCooldownsRef.current} keys...`;
        } else if (stats.activeThreads > 0) {
            status = 'Processing...';
        } else {
            status = 'Finishing...';
        }

        setBatchProgress({ 
            current: stats.completed, 
            total: stats.total, 
            activeThreads: stats.activeThreads,
            standbyKeys: keyPoolRef.current.length,
            cooldownKeys: activeCooldownsRef.current,
            penaltyKeys: 0, 
            deadKeys: stats.deadKeys,
            status: status
        });
    };
    
    updateUI();

    // 3. The Scheduler (Pump)
    const scheduler = async () => {
        // While we have pending tasks AND available keys AND Batch is Active
        while (queueRef.current.length > 0 && keyPoolRef.current.length > 0 && isBatchActiveRef.current) {
            
            // Take one task and one key
            const chunkId = queueRef.current.shift();
            const apiKey = keyPoolRef.current.shift();
            
            if (!chunkId || !apiKey) break;

            if (!chunksRef.current.find(c => c.id === chunkId)) {
                keyPoolRef.current.push(apiKey);
                continue;
            }

            stats.activeThreads++;
            updateUI();

            // Spawn the worker
            processTask(chunkId, apiKey).then(({ success, keyToRecycle, chunkToRetry, delayTime }) => {
                
                if (keyToRecycle) {
                    // It's a valid key, but we might need to delay its return
                    if (delayTime > 0) {
                        activeCooldownsRef.current++;
                        updateUI();
                        
                        setTimeout(() => {
                            keyPoolRef.current.push(keyToRecycle);
                            activeCooldownsRef.current--;
                            updateUI();
                            scheduler(); // Trigger pump when key returns
                        }, delayTime);
                    } else {
                         keyPoolRef.current.push(keyToRecycle);
                    }
                } else {
                    stats.deadKeys++;
                }

                if (chunkToRetry) {
                    // Only push back to queue if we are still active, otherwise drop it (user stopped)
                    if (isBatchActiveRef.current) {
                        queueRef.current.push(chunkToRetry);
                    }
                } else if (success) {
                    stats.completed++;
                }
            }).finally(() => {
                stats.activeThreads--;
                updateUI();
                scheduler(); // Trigger pump when thread frees up
            });
        }
        
        // Check for Exit Conditions
        
        // 1. Manual Stop (Paused)
        // If flag is false, and threads have drained, we exit cleanly.
        if (!isBatchActiveRef.current && stats.activeThreads === 0 && activeCooldownsRef.current === 0) {
            setIsBatchGenerating(false);
            setBatchProgress(prev => prev ? { ...prev, status: 'Paused' } : null);
            return;
        }

        // 2. All Done
        if (queueRef.current.length === 0 && stats.activeThreads === 0 && activeCooldownsRef.current === 0) {
            setIsBatchGenerating(false);
            setBatchProgress(null);
            return;
        }

        // 3. Deadlock (No keys left, none cooling down)
        if (queueRef.current.length > 0 && 
            keyPoolRef.current.length === 0 && 
            stats.activeThreads === 0 && 
            activeCooldownsRef.current === 0) {
            
            if (isBatchActiveRef.current) {
                alert("Process stopped: All API Keys have failed or are exhausted.");
            }
            setIsBatchGenerating(false);
            setBatchProgress(null);
            return;
        }
    };

    // 4. The Worker Unit
    const processTask = async (chunkId: string, apiKey: string) => {
        try {
            const attempts = chunkFailures.get(chunkId) || 0;
            // Note: generateAudio handles UI status updates for the chunk
            await generateAudio(chunkId, true, attempts, apiKey);
            
            // SUCCESS
            // Return key with Standard Cooldown (5.5s) to stay under 15 RPM
            return { success: true, keyToRecycle: apiKey, chunkToRetry: null, delayTime: 5500 };
            
        } catch (error: any) {
            const errMsg = error.message || '';
            const isQuota = errMsg.includes('Quota') || errMsg.includes('429');
            
            if (isQuota) {
                // PENALTY BOX: 60s
                console.warn(`Key ${maskKey(apiKey)} hit quota.`);
                return { success: false, keyToRecycle: apiKey, chunkToRetry: chunkId, delayTime: 60000 };
            } 
            
            // Invalid Key -> Dead
            if (errMsg.includes('403') || errMsg.includes('API_KEY')) {
                 return { success: false, keyToRecycle: null, chunkToRetry: chunkId, delayTime: 0 };
            }

            // Other errors -> Retry logic
             const failures = (chunkFailures.get(chunkId) || 0) + 1;
             chunkFailures.set(chunkId, failures);

             if (failures <= 3) {
                 await delay(1000); 
                 // Return key immediately (or small delay), retry chunk
                 return { success: false, keyToRecycle: apiKey, chunkToRetry: chunkId, delayTime: 1000 };
             } else {
                 // Give up on chunk, keep key
                 return { success: false, keyToRecycle: apiKey, chunkToRetry: null, delayTime: 1000 };
             }
        }
    };

    // Kickstart
    scheduler();
  };

  const pendingChunks = chunks.filter(c => c.status !== 'success');
  const isAllPendingSelected = pendingChunks.length > 0 && pendingChunks.every(c => c.selected);
  const completedCount = chunks.filter(c => c.status === 'success').length;

  return (
    <div 
      className="flex flex-col h-screen bg-slate-900 text-slate-200"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <ApiKeyModal 
        isOpen={showApiKeyModal} 
        onSave={handleApiKeySave} 
        onClose={() => setShowApiKeyModal(false)}
        initialKey={rawApiKeyInput}
      />

      {/* Header */}
      <header className="flex-none bg-slate-850 border-b border-slate-800 p-4">
        <div className="max-w-6xl mx-auto flex justify-between items-center">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center shadow-lg shadow-indigo-500/20">
              <Sparkles className="text-white w-5 h-5" />
            </div>
            <h1 className="text-lg font-bold text-white tracking-tight">AudioSpark <span className="text-slate-500 font-normal">Studio</span></h1>
          </div>
          
          <button 
            onClick={() => setShowApiKeyModal(true)}
            className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-800 border border-slate-700 hover:bg-slate-700 hover:border-slate-600 transition-all text-xs font-medium text-slate-400 hover:text-white"
          >
            <div className={`w-2 h-2 rounded-full ${apiKeys.length > 0 ? 'bg-emerald-500' : 'bg-red-500'}`} />
            <span className="hidden sm:inline">
              {apiKeys.length} Keys Loaded
            </span>
            <Settings2 className="w-3.5 h-3.5 ml-1" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-hidden flex flex-col max-w-6xl mx-auto w-full p-4 lg:p-6 gap-6">
        
        {/* Controls */}
        <div className="flex-none grid grid-cols-1 md:grid-cols-12 gap-6">
          <div className="md:col-span-7 flex flex-col gap-3">
            <div className="flex items-center justify-between text-slate-400 text-sm font-medium">
              <div className="flex items-center gap-2">
                <Settings2 className="w-4 h-4" />
                <span>Global Style Direction</span>
              </div>
              <div className="flex items-center gap-2" title="Fixed seed ensures consistent voice style across chunks">
                <Dices className="w-4 h-4 text-slate-500" />
                <label className="text-xs">Seed:</label>
                <input 
                  type="number" 
                  value={seed}
                  onChange={(e) => setSeed(parseInt(e.target.value) || 0)}
                  className="w-16 bg-slate-800 border border-slate-700 rounded px-2 py-0.5 text-xs text-center text-white focus:border-indigo-500 outline-none"
                />
              </div>
            </div>
            <input
              type="text"
              value={globalPrompt}
              onChange={(e) => setGlobalPrompt(e.target.value)}
              placeholder="E.g., A warm, emotionally expressive young female narrator..."
              className="w-full h-16 bg-[#111827] border border-slate-700 rounded-xl px-4 text-slate-200 placeholder-slate-600 focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 outline-none transition-all"
            />
          </div>
          <div className="md:col-span-5">
            <VoiceSelector selectedVoice={selectedVoice} onSelect={setSelectedVoice} />
          </div>
        </div>

        {/* Files Toolbar */}
        <div className="flex-none flex items-center justify-between pt-4">
          <div className="flex items-center gap-4">
             {chunks.length > 0 && (
              <button 
                onClick={toggleSelectAll}
                className="flex items-center gap-2 text-sm text-slate-400 hover:text-white transition-colors"
              >
                {isAllPendingSelected ? <CheckSquare className="w-5 h-5 text-indigo-400" /> : <Square className="w-5 h-5" />}
                <span>Select All Pending</span>
              </button>
            )}
            <div className="flex items-center gap-2">
              <FileText className="w-5 h-5 text-slate-400" />
              <h2 className="text-lg font-semibold text-white">Files ({chunks.length})</h2>
              {chunks.length > 0 && (
                <span className="ml-3 px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-xs font-medium text-slate-400 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                  <span className={completedCount === chunks.length ? "text-emerald-400" : ""}>
                    {completedCount} / {chunks.length} Done
                  </span>
                </span>
              )}
            </div>
          </div>
          
          <div className="flex items-center gap-3">
            {chunks.length > 0 && (
              <>
                {/* Batch Status Indicator */}
                {isBatchGenerating && batchProgress && (
                  <div className={`
                    flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium border shadow-lg select-none transition-colors
                    ${batchProgress.activeThreads === 0 && batchProgress.cooldownKeys > 0 
                      ? 'bg-amber-900/20 border-amber-500/30 text-amber-200' 
                      : 'bg-slate-800 border-slate-700 text-slate-300'}
                  `}>
                     {batchProgress.activeThreads > 0 ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" />
                     ) : batchProgress.cooldownKeys > 0 ? (
                        <Timer className="w-3.5 h-3.5 animate-pulse text-amber-400" />
                     ) : (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                     )}
                     
                     <span className="flex items-center gap-3">
                        <span className="font-mono">{batchProgress.status}</span>
                        
                        {batchProgress.activeThreads > 0 && (
                             <span className="w-px h-3 bg-slate-600/50"></span>
                        )}

                        {batchProgress.activeThreads > 0 && (
                            <span className="flex items-center gap-2">
                                <span>{batchProgress.current}/{batchProgress.total}</span>
                                <span className="text-emerald-400 flex items-center gap-1" title="Active Threads">
                                    <Zap className="w-3 h-3" fill="currentColor" /> {batchProgress.activeThreads}
                                </span>
                            </span>
                        )}
                        
                        {/* Standby */}
                        {batchProgress.standbyKeys > 0 && (
                            <span className="text-slate-500 flex items-center gap-1" title="Standby Keys (Ready)">
                                <Archive className="w-3 h-3" /> {batchProgress.standbyKeys}
                            </span>
                        )}
                        
                        {/* Cooldown (Total) */}
                        {batchProgress.cooldownKeys > 0 && (
                           <span className="text-amber-400 flex items-center gap-1" title="Cooling Down / Penalty Box">
                              <Hourglass className="w-3 h-3 animate-pulse" /> {batchProgress.cooldownKeys}
                          </span>
                        )}

                        {/* Dead (Invalid) */}
                        {batchProgress.deadKeys > 0 && (
                             <span className="text-slate-600 flex items-center gap-1" title="Dead Keys (Invalid)">
                                <AlertCircle className="w-3 h-3" /> {batchProgress.deadKeys}
                            </span>
                        )}
                     </span>
                  </div>
                )}
                
                 {isBatchGenerating ? (
                    <button 
                      onClick={stopBatch}
                      className="flex items-center gap-2 px-4 py-2 bg-amber-600/10 text-amber-400 border border-amber-600/20 hover:bg-amber-600/20 rounded-lg text-sm font-medium transition-all"
                    >
                      <PauseCircle className="w-4 h-4 fill-amber-400/20" />
                      <span>Pause</span>
                    </button>
                 ) : (
                    <button 
                      onClick={generateSelected}
                      className="flex items-center gap-2 px-4 py-2 bg-emerald-600/10 text-emerald-400 border border-emerald-600/20 hover:bg-emerald-600/20 rounded-lg text-sm font-medium transition-all"
                    >
                      <Play className="w-4 h-4 fill-emerald-400" />
                      <span>{batchProgress && batchProgress.status === 'Paused' ? 'Resume' : 'Run Parallel'}</span>
                    </button>
                 )}

                <button 
                  onClick={mergeAll}
                  className="flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-sm font-medium shadow-lg shadow-indigo-500/20 transition-all"
                >
                  <Merge className="w-4 h-4" />
                  <span>Merge All</span>
                </button>
                <button 
                  onClick={clearAll}
                  className="text-slate-500 hover:text-red-400 text-sm font-medium transition-colors px-2"
                >
                  Clear All
                </button>
              </>
            )}
          </div>
        </div>

        {/* Drop Zone / List */}
        <div className={`
          flex-1 min-h-0 bg-[#0F1623] border rounded-2xl overflow-hidden flex flex-col relative transition-all
          ${isDragging ? 'border-indigo-500 bg-indigo-900/10 ring-2 ring-indigo-500/20' : 'border-slate-800'}
        `}>
          
          {chunks.length === 0 ? (
            <div 
              onClick={() => fileInputRef.current?.click()}
              className="flex-1 flex flex-col items-center justify-center m-4 cursor-pointer group"
            >
              <div className="w-20 h-20 rounded-full bg-slate-800 flex items-center justify-center mb-6 group-hover:scale-110 transition-transform duration-300 shadow-xl border border-slate-700 group-hover:border-indigo-500/50">
                <Upload className="w-10 h-10 text-indigo-400" />
              </div>
              <h3 className="text-xl font-semibold text-white mb-2">Drag & Drop text files here</h3>
              <p className="text-slate-500">or click to browse (.txt supported)</p>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {chunks.map((chunk) => (
                <div 
                  key={chunk.id} 
                  className={`
                    flex flex-col rounded-xl border transition-all duration-200
                    ${chunk.status === 'generating' ? 'bg-indigo-900/10 border-indigo-500/30' : 'bg-[#1a2233] border-slate-800 hover:border-slate-700'}
                  `}
                >
                  <div className="flex items-center gap-4 p-4">
                    {/* Checkbox */}
                    <button 
                      onClick={() => toggleSelection(chunk.id)} 
                      disabled={chunk.status === 'success'}
                      className="flex-none disabled:opacity-30 disabled:cursor-not-allowed transition-opacity"
                    >
                      {chunk.selected 
                        ? <CheckSquare className="w-5 h-5 text-indigo-500" /> 
                        : <Square className="w-5 h-5 text-slate-600 hover:text-slate-400" />
                      }
                    </button>

                    {/* Status Icon */}
                    <div className="flex-none">
                      {chunk.status === 'success' ? (
                        <CheckCircle2 className="w-6 h-6 text-emerald-500" />
                      ) : chunk.status === 'generating' ? (
                        <Loader2 className="w-6 h-6 text-indigo-400 animate-spin" />
                      ) : chunk.status === 'error' ? (
                        <AlertCircle className="w-6 h-6 text-red-500" />
                      ) : (
                        <div className="w-6 h-6 rounded-full border-2 border-slate-600" />
                      )}
                    </div>

                    {/* Info */}
                    <div className="flex-1 min-w-0 flex items-center gap-3 overflow-hidden">
                      <span className="font-medium text-slate-200 shrink-0">
                        {chunk.originFilename} - {chunk.index}
                      </span>
                      
                      <span className="text-xs text-slate-500 bg-slate-800 px-1.5 py-0.5 rounded border border-slate-700 shrink-0">
                        {chunk.text.length} chars
                      </span>

                      {chunk.duration > 0 && (
                        <span className="text-xs text-indigo-400 font-mono bg-indigo-400/10 px-2 py-0.5 rounded shrink-0">
                          {formatTime(chunk.duration)}
                        </span>
                      )}

                      {/* API Key Display */}
                      {chunk.usedApiKey && (
                        <div className="flex items-center gap-1 text-xs text-slate-400 bg-slate-800/80 px-2 py-0.5 rounded border border-slate-700/80 font-mono shrink-0" title={chunk.usedApiKey}>
                          <Key className="w-3 h-3 text-slate-500" />
                          <span>{maskKey(chunk.usedApiKey)}</span>
                        </div>
                      )}

                      {/* Error Message - Expanded with truncate and tooltip */}
                      {chunk.errorMessage && (
                        <div className="flex items-center gap-1 text-xs text-red-400 bg-red-400/10 px-2 py-0.5 rounded border border-red-400/20 max-w-[200px] sm:max-w-[300px]" title={chunk.errorMessage}>
                          <AlertCircle className="w-3 h-3 shrink-0" />
                          <span className="truncate">{chunk.errorMessage}</span>
                        </div>
                      )}
                    </div>

                    {/* Controls */}
                    <div className="flex items-center gap-2 shrink-0">
                       {/* Eye/Edit Toggle */}
                      <button 
                        onClick={() => toggleTextVisibility(chunk.id)}
                        className={`p-2 rounded-lg transition-colors ${chunk.isTextVisible ? 'text-indigo-400 bg-indigo-400/10' : 'text-slate-500 hover:text-slate-300'}`}
                        title={chunk.isTextVisible ? "Hide Text" : "Edit/View Text"}
                      >
                        {chunk.isTextVisible ? <Edit3 className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                      </button>

                      <div className="w-px h-6 bg-slate-700 mx-1" />

                      {chunk.status === 'success' ? (
                        <>
                          <button 
                            onClick={() => playAudio(chunk)}
                            className="p-2 text-slate-400 hover:text-white hover:bg-slate-700 rounded-lg transition-colors"
                            title="Play"
                          >
                            {playingId === chunk.id ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
                          </button>
                          <button 
                            onClick={() => downloadAudio(chunk)}
                            className="p-2 text-slate-400 hover:text-indigo-400 hover:bg-slate-700 rounded-lg transition-colors"
                            title="Download"
                          >
                            <Download className="w-5 h-5" />
                          </button>
                        </>
                      ) : (
                        <button 
                          onClick={() => generateAudio(chunk.id)}
                          disabled={chunk.status === 'generating'}
                          className="p-2 text-slate-400 hover:text-indigo-400 hover:bg-slate-700 rounded-lg transition-colors disabled:opacity-50"
                          title="Generate Single"
                        >
                          <RefreshCw className={`w-5 h-5 ${chunk.status === 'generating' ? 'animate-spin' : ''}`} />
                        </button>
                      )}
                      
                      <button 
                        onClick={() => deleteChunk(chunk.id)}
                        className="p-2 text-slate-600 hover:text-red-400 hover:bg-red-400/10 rounded-lg transition-colors"
                        title="Delete"
                      >
                        <Trash2 className="w-5 h-5" />
                      </button>
                    </div>
                  </div>
                  
                  {/* Expanded Text View with Editor */}
                  {chunk.isTextVisible && (
                    <div className="px-14 pb-4 animate-in slide-in-from-top-2 duration-200">
                      <div className="relative">
                        <textarea
                          value={chunk.text}
                          onChange={(e) => updateChunkText(chunk.id, e.target.value)}
                          className="w-full bg-[#111827] rounded-lg p-3 text-sm text-slate-300 font-mono border border-slate-700/50 shadow-inner focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 outline-none resize-y min-h-[100px] transition-all"
                          spellCheck={false}
                          placeholder="Enter text to synthesize..."
                        />
                         <div className="absolute bottom-3 right-3 flex items-center gap-2 pointer-events-none">
                            <span className="text-[10px] text-slate-600 bg-[#111827]/80 px-1 rounded backdrop-blur-sm">
                              {chunk.text.length} chars
                            </span>
                        </div>
                      </div>
                      <div className="flex justify-between mt-2">
                        <span className="text-[11px] text-slate-500 italic">
                          {chunk.status === 'success' 
                            ? "Editing will require regeneration." 
                            : "Edit text before generating."}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              ))}
              
               <div 
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-slate-800 rounded-xl p-4 flex items-center justify-center gap-3 cursor-pointer hover:bg-slate-800/50 hover:border-slate-700 transition-colors text-slate-500 hover:text-slate-300"
              >
                <Upload className="w-5 h-5" />
                <span className="text-sm font-medium">Add more files</span>
              </div>
            </div>
          )}

          {/* Hidden Input */}
          <input 
            type="file" 
            ref={fileInputRef} 
            onChange={handleFileUpload} 
            accept=".txt" 
            className="hidden" 
          />
        </div>
      </main>
    </div>
  );
}

export default App;