
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { GoogleGenAI, Modality, LiveServerMessage } from '@google/genai';
import { SYSTEM_INSTRUCTION } from './constants';
import { decode, encode, decodeAudioData, createBlob } from './utils/audio-helpers';
import { Message, SessionConfig } from './types';

const App: React.FC = () => {
  const [config, setConfig] = useState<SessionConfig>({
    isActive: false,
    isConnecting: false,
    error: null,
  });
  const [messages, setMessages] = useState<Message[]>([]);
  const [currentTranscript, setCurrentTranscript] = useState<{ user: string; assistant: string }>({ user: '', assistant: '' });

  const sessionRef = useRef<any>(null);
  const audioContextsRef = useRef<{ input: AudioContext; output: AudioContext } | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const sourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const transcriptRef = useRef({ user: '', assistant: '' });

  const stopSession = useCallback(() => {
    if (sessionRef.current) {
      sessionRef.current.close();
      sessionRef.current = null;
    }
    if (audioContextsRef.current) {
      audioContextsRef.current.input.close();
      audioContextsRef.current.output.close();
      audioContextsRef.current = null;
    }
    sourcesRef.current.forEach(s => s.stop());
    sourcesRef.current.clear();
    setConfig({ isActive: false, isConnecting: false, error: null });
  }, []);

  const startSession = async () => {
    if (config.isActive || config.isConnecting) return;

    setConfig(prev => ({ ...prev, isConnecting: true, error: null }));
    
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const inputCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      const outputCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
      audioContextsRef.current = { input: inputCtx, output: outputCtx };

      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY || '' });
      
      const sessionPromise = ai.live.connect({
        model: 'gemini-2.5-flash-native-audio-preview-09-2025',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Charon' } } // Masculine, professional
          },
          systemInstruction: SYSTEM_INSTRUCTION,
          inputAudioTranscription: {},
          outputAudioTranscription: {}
        },
        callbacks: {
          onopen: () => {
            setConfig({ isActive: true, isConnecting: false, error: null });
            
            // Start streaming mic
            const source = inputCtx.createMediaStreamSource(stream);
            const scriptProcessor = inputCtx.createScriptProcessor(4096, 1, 1);
            scriptProcessor.onaudioprocess = (e) => {
              const inputData = e.inputBuffer.getChannelData(0);
              const pcmBlob = createBlob(inputData);
              sessionPromise.then((session) => {
                if (session) session.sendRealtimeInput({ media: pcmBlob });
              });
            };
            source.connect(scriptProcessor);
            scriptProcessor.connect(inputCtx.destination);

            // Force George to introduce himself immediately
            sessionPromise.then(s => {
               s.sendRealtimeInput({ text: "Bonjour George, présente-toi s'il te plaît." });
            });
          },
          onmessage: async (message: LiveServerMessage) => {
            // Audio output
            const audioBase64 = message.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
            if (audioBase64 && audioContextsRef.current) {
              const { output } = audioContextsRef.current;
              nextStartTimeRef.current = Math.max(nextStartTimeRef.current, output.currentTime);
              const buffer = await decodeAudioData(decode(audioBase64), output, 24000, 1);
              const source = output.createBufferSource();
              source.buffer = buffer;
              source.connect(output.destination);
              source.addEventListener('ended', () => sourcesRef.current.delete(source));
              source.start(nextStartTimeRef.current);
              nextStartTimeRef.current += buffer.duration;
              sourcesRef.current.add(source);
            }

            // Interruptions
            if (message.serverContent?.interrupted) {
              sourcesRef.current.forEach(s => s.stop());
              sourcesRef.current.clear();
              nextStartTimeRef.current = 0;
            }

            // Transcription
            if (message.serverContent?.inputTranscription) {
              transcriptRef.current.user += message.serverContent.inputTranscription.text;
              setCurrentTranscript(prev => ({ ...prev, user: transcriptRef.current.user }));
            }
            if (message.serverContent?.outputTranscription) {
              transcriptRef.current.assistant += message.serverContent.outputTranscription.text;
              setCurrentTranscript(prev => ({ ...prev, assistant: transcriptRef.current.assistant }));
            }

            if (message.serverContent?.turnComplete) {
              const newUserMsg: Message = { role: 'user', text: transcriptRef.current.user, timestamp: new Date() };
              const newAiMsg: Message = { role: 'assistant', text: transcriptRef.current.assistant, timestamp: new Date() };
              
              setMessages(prev => [...prev, newUserMsg, newAiMsg].filter(m => m.text.trim() !== ''));
              
              transcriptRef.current = { user: '', assistant: '' };
              setCurrentTranscript({ user: '', assistant: '' });
            }
          },
          onerror: (e) => {
            console.error('Gemini Live Error:', e);
            setConfig(prev => ({ ...prev, error: "Une erreur est survenue lors de la connexion avec George." }));
            stopSession();
          },
          onclose: () => {
            stopSession();
          }
        }
      });

      sessionRef.current = await sessionPromise;

    } catch (err: any) {
      console.error(err);
      setConfig({ isActive: false, isConnecting: false, error: "Impossible d'accéder au microphone ou à l'API." });
    }
  };

  useEffect(() => {
    return () => stopSession();
  }, [stopSession]);

  return (
    <div className="min-h-screen bg-slate-900 flex flex-col items-center p-4 md:p-8">
      {/* Header */}
      <header className="w-full max-w-4xl flex flex-col md:flex-row justify-between items-center mb-8 gap-4">
        <div className="flex items-center gap-4">
          <div className="w-16 h-16 rounded-full overflow-hidden border-2 border-blue-500 shadow-lg shadow-blue-500/20">
            <img src="https://picsum.photos/seed/serena/200" alt="Serena Dellazzeri" className="w-full h-full object-cover" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-white">George</h1>
            <p className="text-slate-400 text-sm">Assistant de Serena Dellazzeri</p>
          </div>
        </div>
        <div className="flex flex-col items-end">
          <span className={`text-xs uppercase tracking-widest font-bold ${config.isActive ? 'text-green-400' : 'text-slate-500'}`}>
            {config.isActive ? '● En ligne' : '○ Hors ligne'}
          </span>
        </div>
      </header>

      {/* Main Voice Interface */}
      <main className="flex-1 w-full max-w-4xl flex flex-col gap-6">
        <section className="bg-slate-800/50 rounded-3xl p-8 flex flex-col items-center justify-center border border-slate-700 shadow-2xl min-h-[400px]">
          <div className="relative mb-12">
            {/* Visualizer Ring */}
            <div className={`absolute -inset-8 rounded-full bg-blue-500/10 blur-2xl transition-all duration-500 ${config.isActive ? 'voice-pulse scale-110 opacity-100' : 'scale-0 opacity-0'}`}></div>
            
            <button
              onClick={config.isActive ? stopSession : startSession}
              disabled={config.isConnecting}
              className={`relative w-32 h-32 rounded-full flex items-center justify-center transition-all duration-300 transform hover:scale-105 active:scale-95 shadow-xl ${
                config.isActive 
                ? 'bg-red-500 hover:bg-red-600 shadow-red-500/20' 
                : 'bg-blue-600 hover:bg-blue-700 shadow-blue-600/20'
              } ${config.isConnecting ? 'animate-pulse cursor-wait' : ''}`}
            >
              {config.isActive ? (
                <svg xmlns="http://www.w3.org/2000/svg" className="h-12 w-12 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              ) : (
                <svg xmlns="http://www.w3.org/2000/svg" className="h-12 w-12 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
                </svg>
              )}
            </button>
          </div>

          <div className="text-center">
            <h2 className="text-xl font-medium text-slate-200 mb-2">
              {config.isConnecting ? "Connexion en cours..." : config.isActive ? "George vous écoute..." : "Démarrer la conversation"}
            </h2>
            <p className="text-slate-400 text-sm max-w-sm mx-auto">
              {config.isActive 
                ? "Parlez naturellement. George répondra immédiatement." 
                : "Cliquez sur le bouton pour poser vos questions sur Serena Dellazzeri."}
            </p>
          </div>

          {config.error && (
            <div className="mt-6 p-4 bg-red-500/10 border border-red-500/20 rounded-xl text-red-400 text-sm text-center">
              {config.error}
            </div>
          )}
        </section>

        {/* Real-time Transcript */}
        {(currentTranscript.user || currentTranscript.assistant || messages.length > 0) && (
          <section className="bg-slate-800/30 rounded-2xl p-6 border border-slate-700/50 h-64 overflow-y-auto flex flex-col gap-4">
            <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-widest mb-2 sticky top-0 bg-slate-900/10 py-1">Transcription Directe</h3>
            
            {messages.map((m, i) => (
              <div key={i} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                <div className={`max-w-[80%] p-3 rounded-2xl text-sm ${
                  m.role === 'user' 
                  ? 'bg-blue-600 text-white rounded-tr-none' 
                  : 'bg-slate-700 text-slate-200 rounded-tl-none'
                }`}>
                  {m.text}
                </div>
              </div>
            ))}

            {currentTranscript.user && (
              <div className="flex flex-col items-end">
                <div className="max-w-[80%] p-3 rounded-2xl text-sm bg-blue-600/50 text-white/80 italic rounded-tr-none animate-pulse">
                  {currentTranscript.user}...
                </div>
              </div>
            )}
            
            {currentTranscript.assistant && (
              <div className="flex flex-col items-start">
                <div className="max-w-[80%] p-3 rounded-2xl text-sm bg-slate-700/50 text-slate-300 italic rounded-tl-none">
                  {currentTranscript.assistant}
                </div>
              </div>
            )}
          </section>
        )}
      </main>

      <footer className="mt-8 text-slate-500 text-xs text-center">
        George est un agent intelligent utilisant Gemini 2.5 Flash Native Audio.
      </footer>
    </div>
  );
};

export default App;
