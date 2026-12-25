// The app's own words: menu, buttons, and mood names for screen readers. What the pet says is in the character's lines.

/** @import { Mood } from './speech.js' */

/** What the pet needs from Orca. `window`: its program. `settings`: the pet's size and whether it is shown. `position`: where it is.
 * `chats`: which chat a session belongs to. `answers`: the command that takes an answer there.
 * @typedef {'window'|'settings'|'position'|'chats'|'answers'} Need */

/** `{name}` is the pet's, `{times}` a number. What the owner is asked before the pet may use Claude is here and not in the character's
 * lines, so that no character can say it differently: `offer` in the bubble, `consent` and what follows it in a window. The same goes
 * for `orcaLost`, where `{what}` is one sentence of `lost` for each thing that no longer works.
 * @typedef {{ talk: string, chats: string, chatsOff: string, chatsUpTo: string, claude: string, offer: string, consent: string, consentDetail: string,
 *    consentChats: string, consentMenu: string, consentYes: string, consentNo: string, noConsent: string,
 *    unsavedOff: string, unsavedOffDetail: string, unsavedChats: string, unsavedChatsDetail: string, unsavedFile: string, voice: string, rest: string, test: string, login: string, quit: string, settings: string, answer: string,
 *    answerInChat: string, ignore: string, ignoreDetail: string, close: string, send: string, field: string, noReply: string, noClaude: string, unknown: string,
 *    orcaChanged: string, orcaLost: string, lost: Record<Need, string>,
 *    moods: Record<Mood, string> }} Labels */

/** @type {{ en: Labels, th: Labels }} */
export const LABELS = {
  en: {
    talk: 'Talk to {name}',
    chats: 'Starts a chat by itself',
    chatsOff: 'Never',
    chatsUpTo: 'Up to {times} a day',
    claude: 'Chats may use Claude',
    offer: 'May I start a chat with you now and then? I need Claude for that. Click to read more first, or close this to say no.',
    consent: 'May {name} use Claude to chat with you?',
    consentDetail: `For every line of its own chats, {name} asks Claude in the background, with the Claude account you are logged in with. This counts towards your plan.

Sent each time:
• the system prompt of {name}, the time, this chat and the last few lines {name} opened a chat with
• for each project of the last 12 hours, whether you worked on it with Claude Code or with Codex: the name of its folder, how many replies were finished or failed, and when
• what Claude Code adds to every request by itself: the path of the app’s folder, which has your user name in it, your system and your shell

Not sent: your files, your screen and your chats with agents.`,
    consentChats: '{name} will also start a chat by itself, up to {times} a day.',
    consentMenu: 'Everything else works without this. You can change it in the menu at any time.',
    consentYes: 'Allow',
    consentNo: 'Don’t allow',
    noConsent: 'Claude is switched off in the menu',
    unsavedOff: 'Claude is switched off, but this could not be saved',
    unsavedOffDetail: '{name} asks Claude nothing for now. After a restart the app may go by your earlier “Allow” again, because it cannot write its settings.',
    unsavedChats: 'How often {name} may start a chat could not be saved',
    unsavedChatsDetail: 'Your choice holds for now. After a restart {name} may start chats as often as you chose before, because the app cannot write its settings.',
    unsavedFile: `Make sure that the disk is not full and that you may change this file, then choose again in the menu. Or delete the file, and {name} asks you first after a restart:
{file}`,
    voice: 'Voice',
    rest: 'Take a break: no bubbles, no voice',
    test: 'Say something',
    login: 'Open at login',
    quit: 'Quit',
    settings: 'Pet settings',
    answer: 'Reply',
    answerInChat: 'Reply in chat',
    ignore: 'Ignore',
    ignoreDetail: 'Don’t remind me of this question again',
    close: 'Close',
    send: 'Send',
    field: 'Reply…',
    noReply: 'Orca does not respond',
    noClaude: 'Claude Code was not found',
    unknown: 'unknown reason',
    orcaChanged: 'Orca has changed. Pet Talk needs an update',
    orcaLost: 'Orca has changed, and Pet Talk needs an update to go with it. {what}',
    lost: {
      window: 'I cannot find Orca’s window, so you see no bubbles.',
      settings: 'I cannot read my size, or whether I am shown.',
      position: 'I cannot read where I am, so the bubble may be in the wrong place.',
      chats: 'I cannot always tell which chat is speaking. Reply there.',
      answers: 'I cannot pass on your replies. Write them in the chat.',
    },
    moods: { happy: 'happy', sulky: 'sulky', shocked: 'shocked', thinking: 'thinking', worried: 'worried', curious: 'curious' },
  },
  th: {
    talk: 'คุยกับ {name}',
    chats: 'ชวนคุยเอง',
    chatsOff: 'ไม่ชวน',
    chatsUpTo: 'ไม่เกินวันละ {times} ครั้ง',
    claude: 'ให้แชตของ pet ใช้ Claude',
    offer: 'ขอชวนคุยบ้างเป็นครั้งคราวได้ไหม ต้องใช้ Claude ช่วยคิด คลิกเพื่ออ่านรายละเอียดก่อน หรือปิดกรอบนี้ถ้าไม่เอา',
    consent: 'ให้ {name} ใช้ Claude คุยกับคุณไหม',
    consentDetail: `ทุกประโยคที่ {name} คุยเอง แอปจะถาม Claude อยู่เบื้องหลัง ด้วยบัญชี Claude ที่คุณ login ไว้ จึงนับรวมในโควต้าของคุณ

สิ่งที่ส่งไปทุกครั้ง:
• system prompt ของ {name} เวลา แชตนี้ และประโยคที่ {name} ใช้ชวนคุยล่าสุดไม่กี่ประโยค
• โปรเจกต์ใน 12 ชั่วโมงล่าสุด ไม่ว่าทำกับ Claude Code หรือ Codex: ชื่อโฟลเดอร์ จำนวนรอบที่เสร็จหรือมีปัญหา และเวลา
• สิ่งที่ Claude Code แนบไปเองทุกครั้ง: path ของโฟลเดอร์แอป ซึ่งมีชื่อผู้ใช้ในเครื่องของคุณ ระบบปฏิบัติการ และ shell

สิ่งที่ไม่ส่ง: ไฟล์ หน้าจอ และแชตที่คุณคุยกับ agent`,
    consentChats: '{name} จะชวนคุยเองด้วย ไม่เกินวันละ {times} ครั้ง',
    consentMenu: 'ส่วนอื่นใช้ได้ตามปกติแม้ไม่อนุญาต และเปลี่ยนใจได้ในเมนูเสมอ',
    consentYes: 'อนุญาต',
    consentNo: 'ไม่อนุญาต',
    noConsent: 'ปิดการใช้ Claude ไว้ในเมนู',
    unsavedOff: 'ปิดการใช้ Claude แล้ว แต่บันทึกไม่ได้',
    unsavedOffDetail: 'ตอนนี้ {name} จะไม่ถาม Claude แต่หลังเปิดแอปใหม่ อาจกลับไปใช้คำว่า “อนุญาต” ที่เคยเลือกไว้ เพราะแอปเขียนไฟล์ settings ไม่ได้',
    unsavedChats: 'บันทึกไม่ได้ว่าให้ {name} ชวนคุยบ่อยแค่ไหน',
    unsavedChatsDetail: 'ตอนนี้ใช้ตามที่คุณเพิ่งเลือก แต่หลังเปิดแอปใหม่ {name} อาจกลับไปชวนคุยตามจำนวนครั้งที่เคยเลือกไว้ เพราะแอปเขียนไฟล์ settings ไม่ได้',
    unsavedFile: `ตรวจว่าดิสก์ไม่เต็มและคุณมีสิทธิ์แก้ไฟล์นี้ แล้วเลือกในเมนูอีกครั้ง หรือลบไฟล์ทิ้ง แล้ว {name} จะถามคุณก่อนหลังเปิดแอปใหม่:
{file}`,
    voice: 'เสียงพูด',
    rest: 'พักก่อน ไม่ขึ้น bubble และไม่มีเสียง',
    test: 'ลองให้พูด',
    login: 'เปิดเองตอนเข้าเครื่อง',
    quit: 'ออก',
    settings: 'ตั้งค่า pet',
    answer: 'ตอบ',
    answerInChat: 'ตอบในแชต',
    ignore: 'ข้าม',
    ignoreDetail: 'ไม่ต้องเตือนคำถามนี้อีก',
    close: 'ปิด',
    send: 'ส่ง',
    field: 'พิมพ์ตอบ…',
    noReply: 'Orca ไม่ตอบ',
    noClaude: 'ไม่พบ Claude Code ในเครื่องนี้',
    unknown: 'ไม่ทราบสาเหตุ',
    orcaChanged: 'Orca เปลี่ยนไป ต้องอัปเดต Pet Talk',
    orcaLost: 'Orca เปลี่ยนไป ต้องอัปเดต Pet Talk ให้เข้ากัน {what}',
    lost: {
      window: 'ตอนนี้หาหน้าต่าง Orca ไม่เจอ จึงไม่มี bubble ให้เห็น',
      settings: 'ตอนนี้อ่านขนาดของ pet ไม่ได้ และไม่รู้ว่าเปิด pet อยู่ไหม',
      position: 'ตอนนี้อ่านตำแหน่งของ pet ไม่ได้ bubble อาจขึ้นผิดที่',
      chats: 'บางครั้งบอกไม่ได้ว่าแชตไหนกำลังพูด ให้ตอบในแชตแทน',
      answers: 'ส่งคำตอบจาก bubble ไม่ได้ ให้พิมพ์ในแชตแทน',
    },
    moods: { happy: 'ดีใจ', sulky: 'งอน', shocked: 'ตกใจ', thinking: 'กำลังคิด', worried: 'กังวล', curious: 'สงสัย' },
  },
};
