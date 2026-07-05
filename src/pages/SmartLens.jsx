import React, { useState, useEffect, useRef } from 'react';
import Layout from '../components/Layout';
import FeatureGuide from '../components/FeatureGuide';
import { GoogleGenerativeAI } from '@google/generative-ai';

const SmartLens = () => {
    const videoRef = useRef(null);
    const canvasRef = useRef(null);
    const streamRef = useRef(null);
    const utteranceRef = useRef(null);

    const [cameraActive, setCameraActive] = useState(false);
    const [capturedImage, setCapturedImage] = useState(null); // base64 representation
    const [capturedMimeType, setCapturedMimeType] = useState('image/jpeg');
    const [activeMode, setActiveMode] = useState('scene'); // 'scene', 'medicine', 'simplify', 'chat'
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [aiResponse, setAiResponse] = useState('');
    const [chatQuery, setChatQuery] = useState('');
    const [chatHistory, setChatHistory] = useState([]); // [{ role: 'user' | 'model', text: '...' }]
    const [customApiKey, setCustomApiKey] = useState('');
    const [showKeyModal, setShowKeyModal] = useState(false);

    // TTS state
    const [voiceEnabled, setVoiceEnabled] = useState(true);
    const [speaking, setSpeaking] = useState(false);
    const [paused, setPaused] = useState(false);
    const [speechRate, setSpeechRate] = useState(1.0);
    const [speechPitch, setSpeechPitch] = useState(1.0);

    // Mode Definitions
    const modes = {
        scene: {
            title: 'Scene Narrator',
            icon: '🌄',
            tag: 'Visually Impaired',
            color: '#8b5cf6',
            description: 'Analyzes visual scenes, highlighting path hazards, spatial orientation (left, right, ahead), and general environment details.',
            prompt: 'You are an assistive vision companion for visually impaired people. Describe the image in detail, focus first on any potential hazards, obstacles, paths or people in the immediate foreground, and then describe the general environment. Keep it concise, spatial (left, right, ahead), and formatted for text-to-speech. Do not use Markdown formatting like bolding (* or **) or bullet points in the speech-friendly summary; write it in natural conversational sentences.'
        },
        medicine: {
            title: 'Meds & Label Reader',
            icon: '💊',
            tag: 'Visually Impaired / Elderly',
            color: '#06b6d4',
            description: 'Extracts critical information from medicine labels, active ingredients, dosage directions, warnings, and safety expiration dates.',
            prompt: 'You are a safety-focused medical label reader for elderly or visually impaired users. Analyze the medicine/food label in the image. Extract and clearly list: 1. Name of the product, 2. Dosage instructions/usage, 3. Warnings and active ingredients, 4. Expiration date (if visible). If any critical safety information is missing or unclear, warn the user. Keep it structured and easy to read aloud in conversational sentences without complex formatting.'
        },
        simplify: {
            title: 'Cognitive Text Simplifier',
            icon: '🧩',
            tag: 'Reading Difficulties',
            color: '#ec4899',
            description: 'Extracts dense/complex text from images, formatting it in simplified language with high-contrast layouts.',
            prompt: 'You are an assistive reading assistant. First, extract all text found in the image. Second, write a simplified, easy-to-read summary in plain, clear language. Use short sentences and simple vocabulary. Format the response clearly with the original extracted text and then the simplified reading guide, separating them with clear labels. Ensure the text is written in clean, conversational prose suitable for being read aloud.'
        },
        chat: {
            title: 'Interactive Lens Chat',
            icon: '💬',
            tag: 'General Assist',
            color: '#10b981',
            description: 'Interact with the scene by asking follow-up questions about the captured image.',
            prompt: 'You are an assistive visual guide. The user has captured an image. Help them answer questions about this image. Keep your answers clear, helpful, and concise.'
        }
    };

    // Load custom API key from localStorage if it exists
    useEffect(() => {
        const savedKey = localStorage.getItem('custom_gemini_api_key');
        if (savedKey) {
            setCustomApiKey(savedKey);
        }
    }, []);

    // Clean up camera stream and voice on component unmount
    useEffect(() => {
        return () => {
            stopCamera();
            stopVoice();
        };
    }, []);

    // Start Webcam Stream
    const startCamera = async () => {
        setError('');
        stopCamera();
        try {
            const constraints = {
                video: {
                    facingMode: 'environment', // default to back camera
                    width: { ideal: 1280 },
                    height: { ideal: 720 }
                }
            };
            const stream = await navigator.mediaDevices.getUserMedia(constraints);
            streamRef.current = stream;
            if (videoRef.current) {
                videoRef.current.srcObject = stream;
            }
            setCameraActive(true);
        } catch (err) {
            console.error('Camera access error:', err);
            setError('Failed to access camera. Please ensure permissions are granted or upload an image file instead.');
        }
    };

    // Stop Webcam Stream
    const stopCamera = () => {
        if (streamRef.current) {
            streamRef.current.getTracks().forEach(track => track.stop());
            streamRef.current = null;
        }
        setCameraActive(false);
    };

    // Capture Frame from Stream
    const captureSnapshot = () => {
        if (!videoRef.current || !canvasRef.current) return;
        const video = videoRef.current;
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');

        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        
        // Mirror check if using front camera (optional, facingMode default is environment)
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

        const dataUrl = canvas.toDataURL('image/jpeg');
        setCapturedImage(dataUrl);
        setCapturedMimeType('image/jpeg');
        setChatHistory([]); // Clear chat history for the new image context
        setAiResponse('');
        stopCamera();

        // Auto trigger analysis
        analyzeImage(dataUrl, 'image/jpeg', activeMode);
    };

    // Handle File Upload
    const handleFileUpload = (e) => {
        const file = e.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onloadend = () => {
            setCapturedImage(reader.result);
            setCapturedMimeType(file.type);
            setChatHistory([]);
            setAiResponse('');
            stopCamera();
            analyzeImage(reader.result, file.type, activeMode);
        };
        reader.readAsDataURL(file);
    };

    // Retrieve the active API key
    const getApiKey = () => {
        return customApiKey.trim() || import.meta.env.VITE_GEMINI_API_KEY || '';
    };

    // Call Gemini API
    const analyzeImage = async (base64Data, mimeType, modeKey, customPrompt = '') => {
        const key = getApiKey();
        if (!key) {
            setError('Gemini API key is required. Please set VITE_GEMINI_API_KEY in your .env or enter it in the settings panel.');
            setShowKeyModal(true);
            return;
        }

        setLoading(true);
        setError('');
        stopVoice();

        try {
            const genAI = new GoogleGenerativeAI(key);
            const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });

            const imagePart = {
                inlineData: {
                    data: base64Data.split(',')[1],
                    mimeType
                }
            };

            const prompt = customPrompt || modes[modeKey].prompt;
            const result = await model.generateContent([prompt, imagePart]);
            const responseText = result.response.text();
            
            setAiResponse(responseText);

            if (modeKey === 'chat' && customPrompt) {
                // Update history
                setChatHistory(prev => [
                    ...prev,
                    { role: 'user', text: customPrompt },
                    { role: 'model', text: responseText }
                ]);
            }

            // Auto-speak if enabled
            if (voiceEnabled) {
                speak(responseText);
            }
        } catch (err) {
            console.error('Gemini API error:', err);
            setError(`AI analysis failed: ${err.message || 'Check your API key and connection.'}`);
        } finally {
            setLoading(false);
        }
    };

    // Handle follow-up chat submit
    const handleChatSubmit = (e) => {
        if (e) e.preventDefault();
        if (!chatQuery.trim() || !capturedImage) return;

        const query = chatQuery;
        setChatQuery('');

        // Perform chat query
        runChatQuery(query);
    };

    const runChatQuery = async (query) => {
        const key = getApiKey();
        if (!key) {
            setError('Gemini API key is required. Please set VITE_GEMINI_API_KEY in your .env or enter it in the settings.');
            setShowKeyModal(true);
            return;
        }

        setLoading(true);
        setError('');
        stopVoice();

        try {
            const genAI = new GoogleGenerativeAI(key);
            const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });

            const imagePart = {
                inlineData: {
                    data: capturedImage.split(',')[1],
                    mimeType: capturedMimeType
                }
            };

            // Compile contents history
            const contents = [];
            // Turn 0: Context Image + First message
            const systemContext = "You are an assistive vision helper. Answer the user's question about the captured image. Keep answers conversational, friendly, and structured. ";
            
            if (chatHistory.length === 0) {
                contents.push({
                    role: 'user',
                    parts: [
                        { text: systemContext + query },
                        imagePart
                    ]
                });
            } else {
                // Add first turn with image
                const firstUserMsg = chatHistory[0];
                contents.push({
                    role: 'user',
                    parts: [
                        { text: systemContext + firstUserMsg.text },
                        imagePart
                    ]
                });

                // Add subsequent turns
                chatHistory.slice(1).forEach(item => {
                    contents.push({
                        role: item.role === 'user' ? 'user' : 'model',
                        parts: [{ text: item.text }]
                    });
                });

                // Add current turn
                contents.push({
                    role: 'user',
                    parts: [{ text: query }]
                });
            }

            const result = await model.generateContent({ contents });
            const responseText = result.response.text();

            setAiResponse(responseText);
            setChatHistory(prev => [
                ...prev,
                { role: 'user', text: query },
                { role: 'model', text: responseText }
            ]);

            if (voiceEnabled) {
                speak(responseText);
            }
        } catch (err) {
            console.error('Chat error:', err);
            setError(`Chat query failed: ${err.message}`);
        } finally {
            setLoading(false);
        }
    };

    // Save Custom API Key
    const saveCustomApiKey = () => {
        if (customApiKey.trim()) {
            localStorage.setItem('custom_gemini_api_key', customApiKey.trim());
        } else {
            localStorage.removeItem('custom_gemini_api_key');
        }
        setShowKeyModal(false);
        setError('');
    };

    // Reset smart lens state for a new capture
    const resetLens = () => {
        stopCamera();
        stopVoice();
        setCapturedImage(null);
        setAiResponse('');
        setChatHistory([]);
        setChatQuery('');
        setError('');
    };

    // --- Voice Synthesis Engine ---
    const speak = (textToSpeak) => {
        if (!textToSpeak) return;
        window.speechSynthesis.cancel(); // cancel any active speech

        // Clean up markdown before speaking to make it sound natural
        const cleanedText = textToSpeak
            .replace(/[\*\#\_]/g, '') // remove markdown symbols
            .replace(/\s+/g, ' ') // standardise spacing
            .trim();

        const utterance = new SpeechSynthesisUtterance(cleanedText);
        utterance.rate = speechRate;
        utterance.pitch = speechPitch;
        utteranceRef.current = utterance;

        utterance.onstart = () => {
            setSpeaking(true);
            setPaused(false);
        };

        utterance.onend = () => {
            setSpeaking(false);
            setPaused(false);
        };

        utterance.onerror = () => {
            setSpeaking(false);
            setPaused(false);
        };

        window.speechSynthesis.speak(utterance);
    };

    const stopVoice = () => {
        window.speechSynthesis.cancel();
        setSpeaking(false);
        setPaused(false);
    };

    const pauseVoice = () => {
        if (speaking && !paused) {
            window.speechSynthesis.pause();
            setPaused(true);
        }
    };

    const resumeVoice = () => {
        if (speaking && paused) {
            window.speechSynthesis.resume();
            setPaused(false);
        }
    };

    // Adjust rate and pitch in real-time if speaking
    useEffect(() => {
        if (speaking && utteranceRef.current) {
            // Web speech API doesn't support changing rate mid-speech on all browsers,
            // so we restart speech if rate changes
            speak(aiResponse);
        }
    }, [speechRate, speechPitch]);

    return (
        <Layout>
            <div style={{ maxWidth: 'var(--container-max)', margin: '4rem auto', padding: '0 1.5rem' }}>
                <header style={{ marginBottom: '3rem', position: 'relative' }}>
                    <div className="section-label" style={{ marginBottom: '1rem', fontSize: '0.75rem', fontWeight: '900', letterSpacing: '0.2em', color: '#8b5cf6' }}>MULTIMODAL ASSISTANT</div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
                        <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.75rem' }}>
                                <h1 style={{ fontSize: '3.5rem', fontWeight: '950', letterSpacing: '-0.04em', lineHeight: '1.1', margin: 0, color: 'var(--text-primary)' }}>
                                    AI Smart <span className="text-gradient" style={{
                                        backgroundImage: 'linear-gradient(135deg, #8b5cf6, #ec4899)',
                                        WebkitBackgroundClip: 'text',
                                        WebkitTextFillColor: 'transparent',
                                        backgroundClip: 'text',
                                        display: 'inline-block'
                                    }}>Lens</span>
                                </h1>
                                <FeatureGuide
                                    title="AI Smart Lens"
                                    steps={[
                                        { title: 'Choose AI Mode', description: 'Select a mode: Scene Narrator (describes environment), Meds & Label Reader (safety labels), Cognitive Simplifier (explains complex text), or Interactive Chat.' },
                                        { title: 'Capture or Upload', description: 'Activate your webcam stream and capture a snapshot, or upload a photo directly from your device storage.' },
                                        { title: 'Interactive Chat', description: 'Once an image is loaded, use the chat box to ask specific questions about what is in the photo.' },
                                        { title: 'Voice Reader', description: 'The AI results are automatically read aloud. Use the voice controllers to pause, adjust speed, or turn speech off.' },
                                        { title: 'API Key Setup', description: 'Use the key button on the header to input your Google Gemini AI key if it is not configured in environment variables.' }
                                    ]}
                                />
                            </div>
                            <p style={{ color: 'var(--text-secondary)', fontSize: '1.1rem', maxWidth: '600px' }}>
                                Powered by Gemini 2.5. Capture scenes, read medication labels, simplify layouts, and interact verbally.
                            </p>
                        </div>
                        <div style={{ display: 'flex', gap: '0.75rem' }}>
                            <button
                                onClick={() => setShowKeyModal(true)}
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '0.5rem',
                                    background: getApiKey() ? 'rgba(16, 185, 129, 0.1)' : 'rgba(239, 68, 68, 0.1)',
                                    border: `1px solid ${getApiKey() ? 'rgba(16, 185, 129, 0.3)' : 'rgba(239, 68, 68, 0.3)'}`,
                                    color: getApiKey() ? '#10b981' : '#ef4444',
                                    padding: '0.6rem 1.2rem',
                                    borderRadius: '100px',
                                    fontSize: '0.85rem',
                                    fontWeight: '900',
                                    cursor: 'pointer',
                                    letterSpacing: '0.05em'
                                }}
                            >
                                🔑 {getApiKey() ? 'API KEY ACTIVE' : 'SET API KEY'}
                            </button>
                        </div>
                    </div>
                </header>

                <div className="flex flex-col lg:flex-row gap-8 md:gap-12 items-start">
                    {/* Viewport Column */}
                    <div style={{ flex: 1.2, width: '100%', display: 'flex', flexDirection: 'column', gap: '2rem' }}>
                        {/* Mode selectors */}
                        <div style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
                            gap: '0.75rem',
                            width: '100%'
                        }}>
                            {Object.entries(modes).map(([key, mode]) => (
                                <button
                                    key={key}
                                    onClick={() => {
                                        setActiveMode(key);
                                        // Re-trigger analysis if image is already loaded and mode is not chat
                                        if (capturedImage && key !== 'chat') {
                                            analyzeImage(capturedImage, capturedMimeType, key);
                                        }
                                    }}
                                    style={{
                                        display: 'flex',
                                        flexDirection: 'column',
                                        alignItems: 'center',
                                        gap: '0.5rem',
                                        padding: '1.2rem 1rem',
                                        borderRadius: '20px',
                                        border: activeMode === key 
                                            ? `2.5px solid ${mode.color}` 
                                            : '1px solid var(--border-subtle)',
                                        background: activeMode === key 
                                            ? `${mode.color}15`
                                            : 'var(--bg-card)',
                                        cursor: 'pointer',
                                        transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
                                        textAlign: 'center',
                                        boxShadow: activeMode === key 
                                            ? `0 10px 20px -10px ${mode.color}35` 
                                            : 'var(--shadow-subtle)'
                                    }}
                                >
                                    <span style={{ 
                                        fontSize: '2.2rem', 
                                        filter: activeMode === key ? `drop-shadow(0 0 10px ${mode.color}80)` : 'none',
                                        transition: 'transform 0.3s ease'
                                    }} className="mode-icon">
                                        {mode.icon}
                                    </span>
                                    <span style={{ 
                                        fontSize: '0.8rem', 
                                        fontWeight: '800', 
                                        color: 'var(--text-primary)',
                                        letterSpacing: '0.02em'
                                    }}>
                                        {mode.title}</span>
                                </button>
                            ))}
                        </div>

                        {/* Camera viewport card */}
                        <div className="card" style={{
                            padding: '0.5rem',
                            background: '#020617',
                            borderRadius: '32px',
                            position: 'relative',
                            overflow: 'hidden',
                            minHeight: '400px',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            justifyContent: 'center',
                            border: '1px solid rgba(255,255,255,0.05)',
                            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)'
                        }}>
                            {/* Live streaming */}
                            {cameraActive && (
                                <div style={{ position: 'relative', width: '100%', height: '100%', display: 'flex', alignItems: 'center' }}>
                                    <video ref={videoRef} autoPlay muted playsInline style={{ width: '100%', display: 'block', borderRadius: '24px' }} />
                                    <div style={{ position: 'absolute', bottom: '1.5rem', left: '50%', transform: 'translateX(-50%)', zIndex: 10 }}>
                                        <button
                                            onClick={captureSnapshot}
                                            className="btn-primary"
                                            style={{
                                                padding: '1rem 2rem',
                                                borderRadius: '50px',
                                                border: 'none',
                                                fontWeight: '900',
                                                background: 'linear-gradient(135deg, #8b5cf6, #ec4899)',
                                                boxShadow: '0 10px 25px rgba(139, 92, 246, 0.4)',
                                                cursor: 'pointer',
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '0.5rem'
                                            }}
                                        >
                                            📸 CAPTURE SNAPSHOT
                                        </button>
                                    </div>
                                </div>
                            )}

                            {/* Static captured image preview */}
                            {!cameraActive && capturedImage && (
                                <div style={{ position: 'relative', width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                                    <img src={capturedImage} alt="captured source" style={{ width: '100%', display: 'block', borderRadius: '24px', maxHeight: '500px', objectFit: 'contain' }} />
                                    <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1rem', width: '100%', padding: '0 1rem 1rem' }}>
                                        <button
                                            onClick={startCamera}
                                            style={{
                                                flex: 1,
                                                padding: '0.8rem',
                                                borderRadius: '100px',
                                                fontWeight: '800',
                                                background: 'rgba(255,255,255,0.05)',
                                                border: '1px solid rgba(255,255,255,0.1)',
                                                color: '#fff',
                                                cursor: 'pointer'
                                            }}
                                        >
                                            🔄 Retake
                                        </button>
                                        <button
                                            onClick={resetLens}
                                            style={{
                                                flex: 1,
                                                padding: '0.8rem',
                                                borderRadius: '100px',
                                                fontWeight: '800',
                                                background: 'rgba(239, 68, 68, 0.1)',
                                                border: '1px solid rgba(239, 68, 68, 0.2)',
                                                color: '#ef4444',
                                                cursor: 'pointer'
                                            }}
                                        >
                                            🗑️ Clear Image
                                        </button>
                                    </div>
                                </div>
                            )}

                            {/* Inactive display (uploader + open camera buttons) */}
                            {!cameraActive && !capturedImage && (
                                <div style={{ textAlign: 'center', color: '#fff', zIndex: 10, padding: '3rem' }}>
                                    <div style={{ fontSize: '4.5rem', marginBottom: '1.5rem', filter: 'drop-shadow(0 0 20px rgba(139, 92, 246, 0.4))' }}>👁️‍🗨️</div>
                                    <h3 style={{ fontSize: '1.5rem', fontWeight: '800', marginBottom: '1.5rem' }}>Visual Reader & Lens</h3>
                                    
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', alignItems: 'center' }}>
                                        <button
                                            onClick={startCamera}
                                            className="btn-primary"
                                            style={{
                                                padding: '1.2rem 3rem',
                                                fontSize: '1.2rem',
                                                borderRadius: '100px',
                                                cursor: 'pointer',
                                                border: 'none',
                                                fontWeight: '900',
                                                background: 'linear-gradient(135deg, #8b5cf6, #ec4899)',
                                                width: '280px'
                                            }}
                                        >
                                            🎥 Turn On Camera
                                        </button>

                                        <div style={{ margin: '0.5rem 0', color: 'var(--text-secondary)', fontWeight: 'bold', fontSize: '0.9rem' }}>OR</div>

                                        <label
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                padding: '1.2rem 3rem',
                                                fontSize: '1.2rem',
                                                borderRadius: '100px',
                                                cursor: 'pointer',
                                                border: '1px solid rgba(255,255,255,0.1)',
                                                background: 'rgba(255,255,255,0.05)',
                                                color: '#fff',
                                                fontWeight: '900',
                                                width: '280px',
                                                textAlign: 'center'
                                            }}
                                        >
                                            📤 Upload Photo
                                            <input type="file" accept="image/*" onChange={handleFileUpload} style={{ display: 'none' }} />
                                        </label>
                                    </div>
                                    {error && <p style={{ color: '#ef4444', marginTop: '1.5rem', fontWeight: '900', fontSize: '0.95rem', background: 'rgba(239, 68, 68, 0.1)', padding: '0.8rem', borderRadius: '12px', maxWidth: '350px', margin: '1.5rem auto 0' }}>{error}</p>}
                                </div>
                            )}

                            {/* Hidden canvas for capturing frame */}
                            <canvas ref={canvasRef} style={{ display: 'none' }} />
                        </div>
                    </div>

                    {/* Output/Analysis Column */}
                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '2rem', width: '100%', minHeight: '400px' }}>
                        {/* Selected Mode Summary */}
                        <div className="card" style={{
                            padding: '1.5rem',
                            borderRadius: '24px',
                            backgroundColor: 'var(--bg-card)',
                            border: '1px solid var(--border-subtle)',
                            transition: 'all 0.3s ease'
                        }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.5rem' }}>
                                <span style={{ fontSize: '1.5rem' }}>{modes[activeMode].icon}</span>
                                <h3 style={{ fontSize: '1.1rem', fontWeight: '900', color: 'var(--text-primary)', margin: 0 }}>{modes[activeMode].title}</h3>
                                <span style={{
                                    fontSize: '0.7rem',
                                    fontWeight: '900',
                                    padding: '2px 8px',
                                    borderRadius: '100px',
                                    border: `1px solid ${modes[activeMode].color}50`,
                                    background: `${modes[activeMode].color}15`,
                                    color: modes[activeMode].color,
                                    textTransform: 'uppercase',
                                    marginLeft: 'auto'
                                }}>{modes[activeMode].tag}</span>
                            </div>
                            <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: '1.4', margin: 0 }}>
                                {modes[activeMode].description}
                            </p>
                        </div>

                        {/* AI Response Output Panel */}
                        <div className="card" style={{
                            padding: '2rem',
                            borderRadius: '32px',
                            backgroundColor: 'var(--bg-card)',
                            border: '1px solid var(--border-subtle)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '1.5rem',
                            flex: 1,
                            transition: 'all 0.3s ease'
                        }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <h3 style={{ fontSize: '0.8rem', fontWeight: '950', letterSpacing: '0.2em', color: 'var(--text-secondary)' }}>AI NARRATION OUTPUT</h3>
                                {loading && (
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: modes[activeMode].color }}>
                                        <div className="spinning" style={{ width: '16px', height: '16px', border: '2px solid currentColor', borderTopColor: 'transparent', borderRadius: '50%' }} />
                                        <span style={{ fontSize: '0.75rem', fontWeight: '900', letterSpacing: '0.05em' }}>ANALYZING...</span>
                                    </div>
                                )}
                            </div>

                            {/* Response content */}
                            <div style={{
                                minHeight: '180px',
                                display: 'flex',
                                flexDirection: 'column',
                                justifyContent: aiResponse || loading ? 'flex-start' : 'center',
                                alignItems: aiResponse || loading ? 'stretch' : 'center',
                                color: 'var(--text-primary)',
                                fontSize: activeMode === 'simplify' ? '1.1rem' : '1rem',
                                lineHeight: activeMode === 'simplify' ? '1.8' : '1.55',
                                fontFamily: activeMode === 'simplify' ? 'Inter, sans-serif' : 'inherit',
                                letterSpacing: activeMode === 'simplify' ? '0.03em' : 'normal'
                            }}>
                                {loading ? (
                                    <p style={{ color: 'var(--text-secondary)', fontStyle: 'italic', margin: 0 }}>
                                        Gemini AI is examining the snapshot. Please stand by...
                                    </p>
                                ) : aiResponse ? (
                                    <div style={{ 
                                        whiteSpace: 'pre-wrap', 
                                        wordBreak: 'break-word',
                                        maxHeight: '380px',
                                        overflowY: 'auto',
                                        paddingRight: '0.5rem',
                                        color: 'var(--text-primary)'
                                    }}>
                                        {aiResponse}
                                    </div>
                                ) : (
                                    <div style={{ textAlign: 'center', color: 'var(--text-secondary)' }}>
                                        <span style={{ fontSize: '3rem', display: 'block', marginBottom: '0.75rem' }}>📷</span>
                                        <p style={{ fontWeight: '800', margin: 0 }}>Awaiting visual input.</p>
                                        <p style={{ fontSize: '0.8rem', marginTop: '0.25rem' }}>Capture a camera frame or upload a photo to start AI translation.</p>
                                    </div>
                                )}
                            </div>

                            {/* TTS Controls */}
                            {aiResponse && !loading && (
                                <div style={{
                                    borderTop: '1px solid rgba(255,255,255,0.05)',
                                    paddingTop: '1.2rem',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '1rem'
                                }}>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
                                        <button
                                            onClick={() => setVoiceEnabled(!voiceEnabled)}
                                            style={{
                                                padding: '0.5rem 1rem',
                                                borderRadius: '100px',
                                                border: 'none',
                                                cursor: 'pointer',
                                                fontWeight: '800',
                                                fontSize: '0.8rem',
                                                background: voiceEnabled ? 'rgba(139, 92, 246, 0.15)' : 'rgba(255,255,255,0.05)',
                                                color: voiceEnabled ? '#a855f7' : 'var(--text-secondary)'
                                            }}
                                        >
                                            {voiceEnabled ? '🔊 Auto-Speech On' : '🔇 Auto-Speech Off'}
                                        </button>

                                        <div style={{ display: 'flex', gap: '0.4rem', marginLeft: 'auto' }}>
                                            {speaking && !paused ? (
                                                <button onClick={pauseVoice} style={speakBtnStyle} title="Pause Voice">⏸️ Pause</button>
                                            ) : speaking && paused ? (
                                                <button onClick={resumeVoice} style={speakBtnStyle} title="Resume Voice">▶️ Resume</button>
                                            ) : (
                                                <button onClick={() => speak(aiResponse)} style={{ ...speakBtnStyle, background: 'rgba(139,92,246,0.1)', color: '#a855f7', borderColor: 'rgba(139,92,246,0.2)' }} title="Speak Content">🔊 Read Aloud</button>
                                            )}
                                            {speaking && (
                                                <button onClick={stopVoice} style={{ ...speakBtnStyle, color: '#ef4444', borderColor: 'rgba(239,68,68,0.2)', background: 'rgba(239,68,68,0.1)' }} title="Stop Speaking">⏹️ Stop</button>
                                            )}
                                        </div>
                                    </div>

                                    {/* Speech Rate & Pitch sliders */}
                                    <div style={{ 
                                        display: 'grid', 
                                        gridTemplateColumns: '1fr 1fr', 
                                        gap: '1rem', 
                                        backgroundColor: 'var(--bg-card-inner)', 
                                        padding: '0.75rem', 
                                        borderRadius: '12px', 
                                        border: '1px solid var(--border-subtle)' 
                                    }}>
                                        <div>
                                            <label style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.7rem', fontWeight: '800', color: 'var(--text-secondary)', marginBottom: '0.4rem' }}>
                                                <span>SPEED RATE</span>
                                                <span>{speechRate.toFixed(1)}x</span>
                                            </label>
                                            <input
                                                type="range"
                                                min="0.5"
                                                max="2.0"
                                                step="0.1"
                                                value={speechRate}
                                                onChange={(e) => setSpeechRate(parseFloat(e.target.value))}
                                            />
                                        </div>
                                        <div>
                                            <label style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.7rem', fontWeight: '800', color: 'var(--text-secondary)', marginBottom: '0.4rem' }}>
                                                <span>PITCH TONE</span>
                                                <span>{speechPitch.toFixed(1)}</span>
                                            </label>
                                            <input
                                                type="range"
                                                min="0.5"
                                                max="1.5"
                                                step="0.1"
                                                value={speechPitch}
                                                onChange={(e) => setSpeechPitch(parseFloat(e.target.value))}
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Interactive Follow-up Chat Panel */}
                        {capturedImage && (
                            <div className="card" style={{
                                padding: '1.5rem',
                                borderRadius: '24px',
                                backgroundColor: 'var(--bg-card)',
                                border: '1px solid var(--border-subtle)',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '1rem',
                                transition: 'all 0.3s ease'
                            }}>
                                <h4 style={{ fontSize: '0.85rem', fontWeight: '900', color: 'var(--text-primary)', margin: 0, display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                    💬 Ask Follow-up Questions
                                </h4>

                                {/* Pre-defined Prompt Chips */}
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                                    {[
                                        { label: 'Is it safe?', prompt: 'Are there any visible safety hazards or obstacles in this image that I should be careful of?' },
                                        { label: 'Read Text', prompt: 'Read all visible text found in this image, word for word.' },
                                        { label: 'Dosage instructions', prompt: 'What are the dosage directions, warnings, or expiration dates shown on this label?' },
                                        { label: 'Where are my items?', prompt: 'Look at the objects in this scene. Describe where items are located spatially (e.g. left side, right side, top, bottom).' }
                                    ].map((chip, index) => (
                                        <button
                                            key={index}
                                            disabled={loading}
                                            onClick={() => {
                                                setChatQuery('');
                                                runChatQuery(chip.prompt);
                                            }}
                                            style={{
                                                padding: '0.4rem 0.8rem',
                                                borderRadius: '100px',
                                                border: '1px solid var(--border-subtle)',
                                                backgroundColor: 'var(--bg-card-inner)',
                                                color: 'var(--text-secondary)',
                                                fontSize: '0.75rem',
                                                fontWeight: '800',
                                                cursor: 'pointer',
                                                transition: 'all 0.2s'
                                            }}
                                        >
                                            {chip.label}
                                        </button>
                                    ))}
                                </div>

                                {/* Chat history thread (nested inside visual chat card if populated) */}
                                {chatHistory.length > 0 && (
                                    <div style={{
                                        maxHeight: '180px',
                                        overflowY: 'auto',
                                        background: 'rgba(0,0,0,0.2)',
                                        padding: '0.75rem',
                                        borderRadius: '12px',
                                        border: '1px solid rgba(255,255,255,0.02)',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '0.75rem'
                                    }}>
                                        {chatHistory.map((item, idx) => (
                                            <div key={idx} style={{
                                                display: 'flex',
                                                flexDirection: 'column',
                                                alignSelf: item.role === 'user' ? 'flex-end' : 'flex-start',
                                                maxWidth: '85%'
                                            }}>
                                                <div style={{
                                                    fontSize: '0.65rem',
                                                    fontWeight: '900',
                                                    color: item.role === 'user' ? '#a855f7' : '#10b981',
                                                    marginBottom: '0.2rem',
                                                    textTransform: 'uppercase',
                                                    textAlign: item.role === 'user' ? 'right' : 'left'
                                                }}>
                                                    {item.role === 'user' ? 'You' : 'Lens AI'}
                                                </div>
                                                <div style={{
                                                    padding: '0.6rem 0.9rem',
                                                    borderRadius: item.role === 'user' ? '16px 16px 2px 16px' : '16px 16px 16px 2px',
                                                    background: item.role === 'user' ? 'rgba(139,92,246,0.15)' : 'rgba(16,185,129,0.1)',
                                                    border: `1px solid ${item.role === 'user' ? 'rgba(139,92,246,0.2)' : 'rgba(16,185,129,0.2)'}`,
                                                    color: '#fff',
                                                    fontSize: '0.85rem',
                                                    lineHeight: '1.4'
                                                }}>
                                                    {item.text}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}

                                {/* Message input */}
                                <form onSubmit={handleChatSubmit} style={{ display: 'flex', gap: '0.5rem' }}>
                                    <input
                                        type="text"
                                        placeholder="Ask a question about the image..."
                                        value={chatQuery}
                                        onChange={(e) => setChatQuery(e.target.value)}
                                        disabled={loading}
                                        style={{
                                            flex: 1,
                                            height: '42px',
                                            borderRadius: '50px',
                                            padding: '0.5rem 1.2rem',
                                            fontSize: '0.85rem'
                                        }}
                                    />
                                    <button
                                        type="submit"
                                        disabled={loading || !chatQuery.trim()}
                                        style={{
                                            width: '42px',
                                            height: '42px',
                                            borderRadius: '50%',
                                            background: loading || !chatQuery.trim() ? 'rgba(255,255,255,0.05)' : 'linear-gradient(135deg, #8b5cf6, #ec4899)',
                                            color: '#fff',
                                            border: 'none',
                                            cursor: 'pointer',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            fontWeight: 'bold',
                                            transition: 'all 0.2s'
                                        }}
                                    >
                                        ➔
                                    </button>
                                </form>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* API Key Modal Fallback */}
            {showKeyModal && (
                <div style={{
                    position: 'fixed',
                    inset: 0,
                    backgroundColor: 'rgba(0,0,0,0.8)',
                    backdropFilter: 'blur(10px)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    zIndex: 100,
                    padding: '1.5rem'
                }}>
                    <div className="card" style={{
                        maxWidth: '450px',
                        width: '100%',
                        padding: '2.5rem',
                        background: '#0f172a',
                        border: '2px solid rgba(139,92,246,0.3)',
                        borderRadius: '24px',
                        boxShadow: '0 25px 50px -12px rgba(139, 92, 246, 0.25)',
                        position: 'relative'
                    }}>
                        <button
                            onClick={() => setShowKeyModal(false)}
                            style={{
                                position: 'absolute',
                                top: '1rem',
                                right: '1rem',
                                background: 'none',
                                border: 'none',
                                color: 'var(--text-secondary)',
                                fontSize: '1.2rem',
                                cursor: 'pointer'
                            }}
                        >
                            ✕
                        </button>
                        <div style={{ fontSize: '3rem', marginBottom: '1rem', textAlign: 'center' }}>🔑</div>
                        <h3 style={{ fontSize: '1.5rem', fontWeight: '900', color: '#fff', marginBottom: '0.5rem', textAlign: 'center' }}>Gemini AI Key Setup</h3>
                        <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', lineHeight: '1.5', marginBottom: '1.5rem', textAlign: 'center' }}>
                            To utilize the multimodal Smart Lens, please enter a Google AI Studio Gemini API Key. The key will be stored securely in your browser's local storage.
                        </p>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: 'var(--text-muted)', marginBottom: '0.5rem', textTransform: 'uppercase' }}>
                                    GEMINI API KEY
                                </label>
                                <input
                                    type="text"
                                    placeholder="Enter AI Studio Key (starts with AIzaSy...)"
                                    value={customApiKey}
                                    onChange={(e) => setCustomApiKey(e.target.value)}
                                    style={{
                                        fontFamily: 'monospace',
                                        fontSize: '0.85rem'
                                    }}
                                />
                            </div>
                            <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1rem' }}>
                                <button
                                    onClick={saveCustomApiKey}
                                    className="btn-primary"
                                    style={{
                                        flex: 2,
                                        padding: '0.8rem',
                                        borderRadius: '100px',
                                        border: 'none',
                                        fontWeight: '900',
                                        cursor: 'pointer',
                                        background: 'linear-gradient(135deg, #8b5cf6, #ec4899)'
                                    }}
                                >
                                    💾 SAVE KEY
                                </button>
                                <button
                                    onClick={() => {
                                        setCustomApiKey('');
                                        localStorage.removeItem('custom_gemini_api_key');
                                        setShowKeyModal(false);
                                    }}
                                    style={{
                                        flex: 1,
                                        padding: '0.8rem',
                                        borderRadius: '100px',
                                        border: '1px solid rgba(255,255,255,0.1)',
                                        background: 'rgba(255,255,255,0.05)',
                                        color: '#fff',
                                        fontWeight: '800',
                                        cursor: 'pointer'
                                    }}
                                >
                                    Reset
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            <style>{`
                @keyframes spin {
                    from { transform: rotate(0deg); }
                    to { transform: rotate(360deg); }
                }
                .spinning {
                    animation: spin 1s linear infinite;
                }
                .text-gradient {
                    background: linear-gradient(135deg, #8b5cf6, #ec4899);
                    -webkit-background-clip: text;
                    -webkit-text-fill-color: transparent;
                }
                .card {
                    background: rgba(15, 23, 42, 0.6);
                    backdrop-filter: blur(20px);
                    transition: transform 0.3s ease, border-color 0.3s ease;
                }
                .card:hover {
                    border-color: rgba(139, 92, 246, 0.3);
                }
            `}</style>
        </Layout>
    );
};

const speakBtnStyle = {
    padding: '0.5rem 1rem',
    borderRadius: '100px',
    border: '1px solid rgba(255,255,255,0.1)',
    background: 'rgba(255,255,255,0.05)',
    color: '#fff',
    cursor: 'pointer',
    fontWeight: '800',
    fontSize: '0.8rem',
    transition: 'all 0.2s'
};

export default SmartLens;
