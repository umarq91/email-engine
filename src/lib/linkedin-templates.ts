import { buildSequence, type Branch, type SequenceGraph } from "./linkedin-flow";

/**
 * Ready-made sequences. Defaults follow what outreach data supports: no invitation note unless the
 * list is small (LinkedIn limits notes on free accounts), short messages that ask one question, and
 * no more than three messages. Text in [add …] must be replaced before a sequence can be saved or used.
 */
export type SequenceTemplate = {
  id: string;
  name: string;
  group: string;
  /** What it does, in one or two plain sentences. */
  summary: string;
  bestFor: string;
  why: string;
  graph: SequenceGraph;
};

const hi = 'Hi {{first_name | default: "there"}}, ';
const message = (label: string, body: string): Branch[number] => ({ type: "message", label, body: hi + body });
const accepted = (delayDays: number, yes: Branch, no: Branch = []): Branch[number] =>
  ({ type: "condition", condition: "accepted", delayDays, yes, no });
const replied = (delayDays: number, no: Branch, yes: Branch = []): Branch[number] =>
  ({ type: "condition", condition: "replied", delayDays, yes, no });
const toEmail: Branch = [{ type: "condition", condition: "has_email", yes: [{ type: "email" }] }];

const intro = message("First message", "thanks for connecting. What’s one repetitive task you’d like to take off your team’s plate?");
const nudge = message("Follow-up", "just checking whether my last message was useful. Is this something your team is looking at right now?");
const goodbye = message("Last message", "I’ll leave it here so I don’t crowd your inbox. If the timing is better later, just reply and we can pick it up.");

export const sequenceTemplates: SequenceTemplate[] = [
  {
    id: "connect", name: "Simple introduction", group: "New people",
    summary: "Sends a connection request, introduces you once they accept, and follows up twice if they stay quiet.",
    bestFor: "Most lists. Start here if you’re not sure.",
    why: "The request goes without a note because free LinkedIn accounts only get a few each month.",
    graph: buildSequence([{ type: "invite", body: "" }, accepted(7, [intro, replied(4, [nudge, replied(7, [goodbye])])])]),
  },
  {
    id: "note", name: "Personal note", group: "New people",
    summary: "Adds a short, personal note to the connection request, then continues that conversation once they accept.",
    bestFor: "A handful of people you really want to reach.",
    why: "Requests with a note tend to earn more replies. Free accounts only get a few notes a month, so save them for your top names and personalise each one before you send it.",
    graph: buildSequence([
      { type: "invite", body: hi + "I’m connecting with people who work on [add the topic you have in common]. Would you be open to sharing notes?" },
      accepted(7, [
        message("First message", "thanks for connecting. I’m curious, how is your team handling [add the topic you have in common] at the moment?"),
        replied(5, [nudge]),
      ]),
    ]),
  },
  {
    id: "warm", name: "Warm up first", group: "New people",
    summary: "Views their profile and likes a post before asking to connect, so your name isn’t completely new. If they don’t accept, it tries one more post, then moves them to email.",
    bestFor: "Senior or busy people who post on LinkedIn.",
    why: "It takes more of your time per person, so keep it for a smaller list. You can skip the like if they haven’t posted.",
    graph: buildSequence([
      { type: "view_profile" }, { type: "wait", delayDays: 1 }, { type: "like_post" }, { type: "wait", delayDays: 1 },
      { type: "invite", body: "" },
      accepted(7, [intro, replied(4, [nudge])], [{ type: "like_post" }, accepted(7, [intro], toEmail)]),
    ]),
  },
  {
    id: "value", name: "Share something useful", group: "New people",
    summary: "Offers a guide, checklist or example instead of a pitch. If they reply, it prepares a message to send it over. If not, it follows up once.",
    bestFor: "When you have something genuinely helpful to give away.",
    why: "Asking “shall I send it?” is easy to say yes to, and shows you who’s interested before you ask for time.",
    graph: buildSequence([
      { type: "invite", body: "" },
      accepted(7, [
        message("Offer it", "thanks for connecting. I put together [add your guide or checklist] for teams like yours. Shall I send it over?"),
        replied(4,
          [message("Offer it once more", "I still have [add your guide or checklist] here if it would help. Want me to send it?")],
          [message("Send it", "here it is: [add the link]. I’d love to hear which part is most relevant to you.")]),
      ]),
    ]),
  },
  {
    id: "event", name: "After an event", group: "People you know",
    summary: "Reminds them where you met in the connection request, then picks up the conversation once they accept.",
    bestFor: "Conferences, webinars and meetups, ideally within a few days.",
    why: "Naming the event in the note tells them who you are. If you’ve used up this month’s notes, clear the note and send the request without one.",
    graph: buildSequence([
      { type: "invite", body: hi + "good to cross paths at [add the event name]. Let’s stay in touch here." },
      accepted(5, [
        message("Pick it back up", "glad we connected after [add the event name]. What was your biggest takeaway?"),
        replied(4, [message("Follow-up", "still thinking about [add the event name]. Would you be up for a quick chat to compare notes?")]),
      ]),
    ]),
  },
  {
    id: "reconnect", name: "Reconnect", group: "People you know",
    summary: "Messages people you’re already connected to. If they reply, it prepares a message suggesting a call. If not, it follows up once.",
    bestFor: "Old contacts, past customers and connections you haven’t spoken to in a while.",
    why: "Existing connections are usually the most likely to reply. Anyone who turns out not to be connected finishes straight away.",
    graph: buildSequence([{
      type: "condition", condition: "connected",
      yes: [
        message("Say hello", "it’s been a while. What are you working on these days?"),
        replied(5,
          [message("Follow-up", "no rush on this. I’d still like to hear how things are going when you have a minute.")],
          [message("Suggest a call", "great to hear from you. Would you be up for a quick call next week to catch up properly?")]),
      ],
    }]),
  },
  {
    id: "mixed", name: "Mixed list", group: "Imported lists",
    summary: "Checks whether you’re already connected. Existing connections get a message right away, and everyone else gets a connection request first.",
    bestFor: "Imported lists where you know some people and not others.",
    why: "It keeps you from sending the wrong opening to someone you already know.",
    graph: buildSequence([{
      type: "condition", condition: "connected",
      yes: [message("Say hello", "it’s been a while. What are you working on these days?"), replied(5, [nudge])],
      no: [{ type: "invite", body: "" }, accepted(7, [intro, replied(4, [nudge])])],
    }]),
  },
  {
    id: "email", name: "LinkedIn, then email", group: "Imported lists",
    summary: "Tries LinkedIn first. Anyone who doesn’t accept or doesn’t reply is moved to your email leads, if you have their address.",
    bestFor: "Lists that include email addresses.",
    why: "People you can’t reach on LinkedIn aren’t lost. Moving someone to email doesn’t send anything by itself.",
    graph: buildSequence([{ type: "invite", body: "" }, accepted(7, [intro, replied(4, [nudge, replied(5, toEmail)])], toEmail)]),
  },
  {
    id: "blank", name: "Blank sequence", group: "",
    summary: "",
    bestFor: "", why: "",
    graph: buildSequence([]),
  },
];
