import React, { useContext, useEffect, useRef, useState } from 'react'
import { userDataContext } from '../context/UserContext'
import { useNavigate } from 'react-router-dom'
import axios from 'axios'
import aiImg from "../assets/ai.gif"
import { CgMenuRight } from "react-icons/cg";
import { RxCross1 } from "react-icons/rx";
import userImg from "../assets/user.gif"

function Home() {
  const {userData,serverUrl,setUserData,getGeminiResponse}=useContext(userDataContext)
  const navigate=useNavigate()
  const [listening,setListening]=useState(false)
  const [userText,setUserText]=useState("")
  const [aiText,setAiText]=useState("")
  const isSpeakingRef=useRef(false)
  const recognitionRef=useRef(null)
  const [ham,setHam]=useState(false)
  const isRecognizingRef=useRef(false)
  const synth=window.speechSynthesis

  // backoff state for restarts
  const backoffRef = useRef(0)
  const restartTimeoutRef = useRef(null)
  const mountedRef = useRef(true)

  const handleLogOut=async ()=>{
    try {
      const result=await axios.get(`${serverUrl}/api/auth/logout`,{withCredentials:true})
      setUserData(null)
      navigate("/signin")
    } catch (error) {
      setUserData(null)
      console.log(error)
    }
  }

  const startRecognition = () => {
    const r = recognitionRef.current
    if (!r) return
    // don't start if already recognizing
    if (isRecognizingRef.current) {
      console.log("Recognition already running — skipping start()");
      return
    }
    try {
      r.start();
      console.log("Recognition requested to start");
    } catch (error) {
      // InvalidStateError happens if start called while engine busy; ignore
      if (error.name !== "InvalidStateError") {
        console.error("Start error:", error);
      } else {
        console.log("Start called during invalid state:", error.name);
      }
    }
  }

  const stopRecognition = () => {
    const r = recognitionRef.current
    if (!r) return
    try {
      // prefer stop() if running, else abort()
      r.stop();
    } catch (e) {
      try { r.abort(); } catch (e2) {}
    }
    isRecognizingRef.current = false
    setListening(false)
  }

  const cancelScheduledRestart = () => {
    if (restartTimeoutRef.current) {
      clearTimeout(restartTimeoutRef.current)
      restartTimeoutRef.current = null
    }
  }

  const scheduleRestart = (reason) => {
    cancelScheduledRestart()
    // don't schedule if unmounted or currently speaking
    if (!mountedRef.current || isSpeakingRef.current) return

    // increment backoff up to a cap
    backoffRef.current = Math.min(backoffRef.current + 1, 7)
    // delay: 500ms * 2^(backoff-1) with cap of 30s
    const delay = Math.min(500 * Math.pow(2, backoffRef.current - 1), 30000)
    console.log(`Scheduling recognition restart (reason=${reason}) in ${delay}ms (backoff=${backoffRef.current})`)

    restartTimeoutRef.current = setTimeout(() => {
      restartTimeoutRef.current = null
      if (!mountedRef.current || isSpeakingRef.current) return
      try {
        // create a fresh start attempt
        const r = recognitionRef.current
        if (!r) return
        startRecognition()
      } catch (e) {
        console.error("Restart attempt failed:", e)
        // schedule another try with increased backoff
        scheduleRestart("exception")
      }
    }, delay)
  }

  const speak = (text) => {
    if (!text) return
    const utterence = new SpeechSynthesisUtterance(text)
    utterence.lang = 'hi-IN';

    // choose hi-IN voice if available (voices may load asynchronously)
    const voices = window.speechSynthesis.getVoices()
    const hindiVoice = voices.find(v => v.lang === 'hi-IN' || v.lang.startsWith('hi'));
    if (hindiVoice) utterence.voice = hindiVoice

    // mark speaking and cancel recognition while speaking to avoid double mic/speech collisions
    isSpeakingRef.current = true
    // stop recognition while speaking (if running)
    try { recognitionRef.current?.stop(); } catch (e) {}

    utterence.onend = () => {
      setAiText("");
      isSpeakingRef.current = false;
      // reset backoff so next start is immediate
      backoffRef.current = 0
      // restart recognition after a small delay to avoid race with the browser audio stack
      setTimeout(() => {
        if (!mountedRef.current) return
        scheduleRestart("tts-ended") // schedule a short restart
      }, 300)
    }

    // stop any prior speech and speak
    try { synth.cancel(); } catch (e) {}
    synth.speak(utterence)
  }

  const handleCommand=(data)=>{
    const {type,userInput,response}=data
    speak(response);

    if (type === 'google-search') {
      const query = encodeURIComponent(userInput);
      window.open(`https://www.google.com/search?q=${query}`, '_blank');
    }
    if (type === 'calculator-open') {
      window.open(`https://www.google.com/search?q=calculator`, '_blank');
    }
    if (type === "instagram-open") {
      window.open(`https://www.instagram.com/`, '_blank');
    }
    if (type ==="facebook-open") {
      window.open(`https://www.facebook.com/`, '_blank');
    }
    if (type ==="weather-show") {
      window.open(`https://www.google.com/search?q=weather`, '_blank');
    }
    if (type === 'youtube-search' || type === 'youtube-play') {
      const query = encodeURIComponent(userInput);
      window.open(`https://www.youtube.com/results?search_query=${query}`, '_blank');
    }
  }

  useEffect(() => {
    mountedRef.current = true

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      console.warn("SpeechRecognition not supported in this browser.");
      return;
    }

    // create recognition instance
    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.lang = 'en-US';
    recognition.interimResults = false;

    recognitionRef.current = recognition

    // when recognition starts successfully, reset backoff
    recognition.onstart = () => {
      console.log("recognition.onstart")
      isRecognizingRef.current = true;
      setListening(true);
      backoffRef.current = 0;
    }

    recognition.onend = () => {
      console.log("recognition.onend")
      isRecognizingRef.current = false;
      setListening(false);

      // if we're speaking or component unmounted, don't restart
      if (!mountedRef.current || isSpeakingRef.current) {
        console.log("Not restarting: unmounted or speaking");
        return;
      }

      // do not immediately restart — use backoff
      // If the engine called onend without an error, it's often normal (single-shot),
      // so we try to restart after a short backoff.
      scheduleRestart("onend");
    }

    recognition.onerror = (event) => {
      console.warn("recognition.onerror:", event.error)
      isRecognizingRef.current = false;
      setListening(false);

      // fatal errors: do not attempt automatic restarts
      const fatal = ["not-allowed", "service-not-allowed", "permission-denied"]
      if (fatal.includes(event.error)) {
        console.error("Fatal recognition error (no auto-restart):", event.error)
        return
      }

      // aborted often means the engine was interrupted; schedule a restart with backoff
      // don't restart immediately in tight loop
      scheduleRestart(`error:${event.error}`)
    }

    recognition.onresult = async (e) => {
  const transcript = e.results[e.results.length - 1][0].transcript.trim();
  console.log("recognition.onresult ->", transcript);

  // Avoid processing empty transcripts
  if (!transcript) return;

  // Stop recognition and process the transcript immediately
  try { recognition.stop(); } catch (err) {}
  isRecognizingRef.current = false;
  setListening(false);

  // send to your assistant and handle response/commands
  try {
    const data = await getGeminiResponse(transcript);
    handleCommand(data);
    setAiText(data.response);
    setUserText("");
  } catch (err) {
    console.error("Error getting Gemini response:", err);
  }
};


    // Try to start after short delay (gives TTS greeting a chance to run)
    const initialStartDelay = setTimeout(() => {
      if (!mountedRef.current || isSpeakingRef.current) return;
      try {
        recognition.start();
        console.log("Initial recognition.start() requested");
      } catch (e) {
        if (e.name !== "InvalidStateError") console.error(e);
      }
    }, 900);

    // speak a greeting (your existing greeting)
    try {
      const greeting = new SpeechSynthesisUtterance(`Hello ${userData.name}, what can I help you with?`);
      greeting.lang = 'hi-IN';
      // ensure voices loaded — set voice if available
      const voices = window.speechSynthesis.getVoices();
      const hindiVoice = voices.find(v => v.lang === 'hi-IN' || v.lang.startsWith('hi'));
      if (hindiVoice) greeting.voice = hindiVoice;
      window.speechSynthesis.speak(greeting);
    } catch (e) {
      console.warn("Greeting speech failed:", e)
    }

    // Ensure voices available for later speak() calls
    const onVoicesChanged = () => {
      // no-op; just ensures getVoices() populates
      console.log("voiceschanged event fired; voices count:", window.speechSynthesis.getVoices().length)
    }
    window.speechSynthesis.addEventListener?.("voiceschanged", onVoicesChanged)

    // cleanup on unmount
    return () => {
      mountedRef.current = false
      clearTimeout(initialStartDelay)
      cancelScheduledRestart()
      try {
        // remove event listeners and stop recognition
        recognition.onstart = null
        recognition.onend = null
        recognition.onerror = null
        recognition.onresult = null
        try { recognition.stop(); } catch (e) {}
        try { recognition.abort(); } catch (e) {}
      } catch (e) {}
      try { window.speechSynthesis.removeEventListener?.("voiceschanged", onVoicesChanged) } catch (e) {}
      setListening(false)
      isRecognizingRef.current = false
    }
  }, []) // run once

  return (
    <div className='w-full h-[100vh] bg-gradient-to-t from-[black] to-[#02023d] flex justify-center items-center flex-col gap-[15px] overflow-hidden'>
      <CgMenuRight className='lg:hidden text-white absolute top-[20px] right-[20px] w-[25px] h-[25px]' onClick={()=>setHam(true)}/>
      <div className={`absolute lg:hidden top-0 w-full h-full bg-[#00000053] backdrop-blur-lg p-[20px] flex flex-col gap-[20px] items-start ${ham?"translate-x-0":"translate-x-full"} transition-transform`}>
 <RxCross1 className=' text-white absolute top-[20px] right-[20px] w-[25px] h-[25px]' onClick={()=>setHam(false)}/>
 <button className='min-w-[150px] h-[60px]  text-black font-semibold   bg-white rounded-full cursor-pointer text-[19px] ' onClick={handleLogOut}>Log Out</button>
      <button className='min-w-[150px] h-[60px]  text-black font-semibold  bg-white  rounded-full cursor-pointer text-[19px] px-[20px] py-[10px] ' onClick={()=>navigate("/customize")}>Customize your Assistant</button>

<div className='w-full h-[2px] bg-gray-400'></div>
<h1 className='text-white font-semibold text-[19px]'>History</h1>

<div className='w-full h-[400px] gap-[20px] overflow-y-auto flex flex-col truncate'>
  {userData.history?.map((his, idx)=>(
    <div key={idx} className='text-gray-200 text-[18px] w-full h-[30px]  '>{his}</div>
  ))}

</div>

      </div>
      <button className='min-w-[150px] h-[60px] mt-[30px] text-black font-semibold absolute hidden lg:block top-[20px] right-[20px]  bg-white rounded-full cursor-pointer text-[19px] ' onClick={handleLogOut}>Log Out</button>
      <button className='min-w-[150px] h-[60px] mt-[30px] text-black font-semibold  bg-white absolute top-[100px] right-[20px] rounded-full cursor-pointer text-[19px] px-[20px] py-[10px] hidden lg:block ' onClick={()=>navigate("/customize")}>Customize your Assistant</button>
      <div className='w-[300px] h-[400px] flex justify-center items-center overflow-hidden rounded-4xl shadow-lg'>
<img src={userData?.assistantImage} alt="" className='h-full object-cover'/>
      </div>
      <h1 className='text-white text-[18px] font-semibold'>I'm {userData?.assistantName}</h1>
      {!aiText && <img src={userImg} alt="" className='w-[200px]'/>}
      {aiText && <img src={aiImg} alt="" className='w-[200px]'/>}

    <h1 className='text-white text-[18px] font-semibold text-wrap'>{userText?userText:aiText?aiText:null}</h1>

    </div>
  )
}

export default Home
