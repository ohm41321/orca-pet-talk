// What a pet says without an agent when its character does not bring lines of its own. `{name}` is the pet's name.

/** @import { Lines } from './persona.js' */

/** @type {{ en: Lines, th: Lines }} */
export const LINES = {
  en: {
    finished: '{project} is done. Come and have a look?',
    question: 'A question for you: {question}',
    plan: 'The plan for {project} is ready and waits for your OK.',
    trouble: '{project} ran into trouble. Can you take a look?',
    somewhere: 'your work',
    reminders: ['Still waiting for your answer.', 'That question is still open.', 'Your answer is all that is missing.', 'I will stop asking now. The question stays here.'],
    test: '{name} is here. Can you see me?',
    listening: 'I am listening. What is on your mind?',
    speechless: 'I cannot think of anything to say: {reason}',
    sent: 'Sent to the chat.',
    blocked: 'That chat has an open box. Answer it there first, please.',
    refused: 'I could not send it: {reason}',
    unsure: 'I am not sure it arrived. Look in the chat before you send it again.',
    answered: '(Typed in the bubble of {name} that said “{line}”)',
    poked: ['Yes?', 'That tickles.', 'I am awake, I am awake.'],
    dragged: ['A new place. I like it.', 'Careful with me, please.', 'The view is better from here.'],
  },
  th: {
    finished: '{project} เสร็จแล้ว แวะมาดูหน่อย',
    question: 'มีเรื่องถามหน่อย: {question}',
    plan: 'แผนของ {project} พร้อมแล้ว รอให้ดูอยู่',
    trouble: '{project} มีปัญหา ช่วยมาดูหน่อย',
    somewhere: 'งานที่ฝากไว้',
    reminders: ['ยังรอคำตอบอยู่นะ', 'คำถามเมื่อกี้ยังไม่ได้ตอบเลย', 'ขาดแค่คำตอบเดียวก็ไปต่อได้แล้ว', 'ไม่ถามแล้วนะ แต่คำถามยังอยู่ตรงนี้'],
    test: '{name} อยู่ตรงนี้ เห็นไหม',
    listening: 'ฟังอยู่ อยากคุยเรื่องอะไรดี',
    speechless: 'คิดคำพูดไม่ออก: {reason}',
    sent: 'ส่งเข้าแชตให้แล้ว',
    blocked: 'แชตนี้มีกล่องรอให้กดอยู่ ตอบในแชตก่อนนะ',
    refused: 'ส่งไม่ได้: {reason}',
    unsure: 'ไม่แน่ใจว่าส่งถึงไหม ดูในแชตก่อนส่งซ้ำนะ',
    answered: '(พิมพ์ตอบใน bubble ของ {name} ที่พูดว่า “{line}”)',
    poked: ['ว่าไง', 'จั๊กจี้นะ', 'ตื่นอยู่ ตื่นอยู่'],
    dragged: ['ที่ใหม่ก็ดีนะ', 'เบาๆ หน่อยนะ', 'ตรงนี้วิวดีกว่า'],
  },
};
