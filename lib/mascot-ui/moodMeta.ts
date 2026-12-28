import type { MascotMood } from "@/types/mascot";

export interface MascotMoodMeta {
  mood: MascotMood;
  label: string;
  hindiStatus: string;
  description: string;
  auraClass: string;
  sampleCaption: string;
}

export const MASCOT_MOOD_LIST: MascotMoodMeta[] = [
  {
    mood: "idle",
    label: "Idle",
    hindiStatus: "तैयार हूँ",
    description: "Gentle breathing bob, warm crescent eyes, blinking every 3–5s.",
    auraClass: "bg-primary/10",
    sampleCaption: "बोलिए, आज Hello Pizza Cafe से क्या ऑर्डर करें?",
  },
  {
    mood: "greeting",
    label: "Greeting",
    hindiStatus: "नमस्ते!",
    description: "Waves right hand cheerfully with big smile & chef hat bounce.",
    auraClass: "bg-accent-orange/20",
    sampleCaption: "नमस्ते राहुल जी! गुड इवनिंग, आप कैसे हैं? आज क्या खाने का मन है?",
  },
  {
    mood: "listening",
    label: "Listening",
    hindiStatus: "सुन रहा हूँ...",
    description: "Attentive wide visor eyes, gentle lean forward, glowing mic ring.",
    auraClass: "bg-primary/20",
    sampleCaption: "हाँ जी, बोलिए — पिज़्ज़ा या बर्गर, कौन सा देखना चाहेंगे?",
  },
  {
    mood: "thinking",
    label: "Thinking",
    hindiStatus: "ढूँढ रहा हूँ...",
    description: "Glancing visor eyes + orbiting golden dots while checking menu.",
    auraClass: "bg-warning/20",
    sampleCaption: "एक सेकंड, मैं मेनू में आपके लिए बेस्ट ऑप्शन देख रहा हूँ...",
  },
  {
    mood: "speaking",
    label: "Speaking",
    hindiStatus: "बोल रहा हूँ",
    description: "7 golden soundwave bars react live to mouthOpen (0–100) audio RMS.",
    auraClass: "bg-accent-orange/20",
    sampleCaption: "यह रहे हमारे सभी पिज़्ज़ा! Margherita या Farmhouse — कौन सा ऐड करूँ?",
  },
  {
    mood: "happy_cart",
    label: "Happy Cart",
    hindiStatus: "कार्ट में जुड़ गया!",
    description: "Joyful hop, star-bright visor eyes, sparkle burst on addToCart.",
    auraClass: "bg-success/20",
    sampleCaption: "बढ़िया चॉइस! Medium Farmhouse + Extra Cheese कार्ट में जुड़ गया।",
  },
  {
    mood: "order_confirmed",
    label: "Confirmed",
    hindiStatus: "ऑर्डर कन्फ़र्म!",
    description: "Celebratory jump, both arms cheering, confetti pop on POS submit.",
    auraClass: "bg-success/25",
    sampleCaption: "वाह! आपका ऑर्डर किचन में भेज दिया गया है। पेमेंट काउंटर पर करें!",
  },
  {
    mood: "confused",
    label: "Confused",
    hindiStatus: "दोबारा बोलिए?",
    description: "Gentle head tilt + soft question mark badge for noisy audio.",
    auraClass: "bg-warning/25",
    sampleCaption: "माफ़ कीजिए, शोर की वजह से सुनाई नहीं दिया — दोबारा बोलिए या टैप करें।",
  },
  {
    mood: "error_offline",
    label: "Offline",
    hindiStatus: "वॉइस अभी ऑफ़लाइन",
    description: "Sleepy apologetic visor + small amber dot; touch ordering still works.",
    auraClass: "bg-warm-300/40",
    sampleCaption: "अभी वॉइस सर्विस बिज़ी है — आप नीचे बटन टैप करके ऑर्डर कर सकते हैं!",
  },
];

export const MASCOT_MOOD_MAP: Record<MascotMood, MascotMoodMeta> = MASCOT_MOOD_LIST.reduce(
  (acc, item) => {
    acc[item.mood] = item;
    return acc;
  },
  {} as Record<MascotMood, MascotMoodMeta>
);
