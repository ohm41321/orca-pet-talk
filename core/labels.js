// The app's own words: menu, buttons, and mood names for screen readers. What the pet says is in the character's lines.

/** @import { Mood } from './speech.js' */

/** @typedef {{ voice: string, rest: string, test: string, login: string, quit: string, settings: string, answer: string,
 *    answerInChat: string, close: string, send: string, field: string, noReply: string, unknown: string,
 *    moods: Record<Mood, string> }} Labels */

/** @type {{ en: Labels, th: Labels }} */
export const LABELS = {
  en: {
    voice: 'Voice',
    rest: 'Take a break: no bubbles, no voice',
    test: 'Say something',
    login: 'Open at login',
    quit: 'Quit',
    settings: 'Pet settings',
    answer: 'Reply',
    answerInChat: 'Reply in the chat',
    close: 'Close',
    send: 'Send',
    field: 'Reply…',
    noReply: 'Orca does not respond',
    unknown: 'unknown reason',
    moods: { happy: 'happy', sulky: 'sulky', shocked: 'shocked', thinking: 'thinking', worried: 'worried', curious: 'curious' },
  },
  th: {
    voice: 'เสียงพูด',
    rest: 'พักก่อน ไม่ขึ้น bubble และไม่มีเสียง',
    test: 'ลองให้พูด',
    login: 'เปิดเองตอนเข้าเครื่อง',
    quit: 'ออก',
    settings: 'ตั้งค่า pet',
    answer: 'ตอบ',
    answerInChat: 'ตอบในแชต',
    close: 'ปิด',
    send: 'ส่ง',
    field: 'พิมพ์ตอบ…',
    noReply: 'Orca ไม่ตอบ',
    unknown: 'ไม่ทราบสาเหตุ',
    moods: { happy: 'ดีใจ', sulky: 'งอน', shocked: 'ตกใจ', thinking: 'กำลังคิด', worried: 'กังวล', curious: 'สงสัย' },
  },
};
