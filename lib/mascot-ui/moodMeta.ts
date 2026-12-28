import type { MascotMood } from "@/types/mascot";

export interface MascotMoodMeta {
  mood: MascotMood;
  label: string;
  hindiStatus: string;
  description: string;
  sampleCaption: string;
  sampleAudioUrl: string;
}

export const MASCOT_MOOD_LIST: MascotMoodMeta[] = [
  {
    mood: "idle",
    label: "Idle",
    hindiStatus: "तैयार हूँ",
    description: "Gentle breathing bob, warm crescent eyes, blinking every 3–5s.",
    sampleCaption: "बोलिए, आज Hello Pizza Cafe से क्या ऑर्डर करें?",
    sampleAudioUrl: "/mascot/samples/idle.mp3",
  },
  {
    mood: "greeting",
    label: "Greeting",
    hindiStatus: "नमस्ते!",
    description: "Polite forward bow followed by two smooth shoulder waves.",
    sampleCaption: "नमस्ते राहुल जी! गुड इवनिंग, आप कैसे हैं? आज क्या खाने का मन है?",
    sampleAudioUrl: "/mascot/samples/greeting.mp3",
  },
  {
    mood: "listening",
    label: "Listening",
    hindiStatus: "सुन रही हूँ...",
    description: "Attentive wide visor eyes, gentle lean forward, glowing mic ring.",
    sampleCaption: "हाँ जी, बोलिए — पिज़्ज़ा या बर्गर, कौन सा देखना चाहेंगे?",
    sampleAudioUrl: "/mascot/samples/listening.mp3",
  },
  {
    mood: "thinking",
    label: "Thinking",
    hindiStatus: "ढूँढ रही हूँ...",
    description: "Glancing visor eyes + orbiting golden dots while checking menu.",
    sampleCaption: "एक सेकंड, मैं मेनू में आपके लिए बेस्ट ऑप्शन देख रही हूँ...",
    sampleAudioUrl: "/mascot/samples/thinking.mp3",
  },
  {
    mood: "speaking",
    label: "Speaking",
    hindiStatus: "बोल रही हूँ",
    description: "7 golden soundwave bars react live to mouthOpen (0–100) audio RMS.",
    sampleCaption: "यह रहे हमारे सभी पिज़्ज़ा! Margherita या Farmhouse — कौन सा ऐड करूँ?",
    sampleAudioUrl: "/mascot/samples/speaking.mp3",
  },
  {
    mood: "happy_cart",
    label: "Happy Cart",
    hindiStatus: "कार्ट में जुड़ गया!",
    description: "Warm appreciative nod, star-bright visor eyes, golden sparkles on addToCart.",
    sampleCaption: "बढ़िया चॉइस! Medium Farmhouse + Extra Cheese कार्ट में जुड़ गया।",
    sampleAudioUrl: "/mascot/samples/happy_cart.mp3",
  },
  {
    mood: "order_confirmed",
    label: "Confirmed",
    hindiStatus: "ऑर्डर कन्फ़र्म!",
    description: "Polite thank-you bow, proud pizza presentation, subtle golden sparkles.",
    sampleCaption: "वाह! आपका ऑर्डर किचन में भेज दिया गया है। पेमेंट काउंटर पर करें!",
    sampleAudioUrl: "/mascot/samples/order_confirmed.mp3",
  },
  {
    mood: "confused",
    label: "Confused",
    hindiStatus: "दोबारा बोलिए?",
    description: "Gentle head tilt + soft question mark badge for noisy audio.",
    sampleCaption: "माफ़ कीजिए, शोर की वजह से सुनाई नहीं दिया — दोबारा बोलिए या टैप करें।",
    sampleAudioUrl: "/mascot/samples/confused.mp3",
  },
  {
    mood: "error_offline",
    label: "Offline",
    hindiStatus: "वॉइस अभी ऑफ़लाइन",
    description: "Sleepy apologetic visor + small amber dot; touch ordering still works.",
    sampleCaption: "अभी वॉइस सर्विस बिज़ी है — आप नीचे बटन टैप करके ऑर्डर कर सकते हैं!",
    sampleAudioUrl: "/mascot/samples/error_offline.mp3",
  },
];

export const MASCOT_MOOD_MAP: Record<MascotMood, MascotMoodMeta> = MASCOT_MOOD_LIST.reduce(
  (acc, item) => {
    acc[item.mood] = item;
    return acc;
  },
  {} as Record<MascotMood, MascotMoodMeta>
);
