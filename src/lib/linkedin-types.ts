import type { Event, Prospect, Sentiment, Sequence, Step } from "./linkedin";
import type { SequenceGraph, SequenceNode } from "./linkedin-flow";

export type CreateInput = {
  name: string;
  senderName: string;
  senderUrl: string;
  plan: "basic" | "premium" | "sales";
  mode: "connect" | "inmail";
  /** Flat copy used by campaigns without a branching sequence. */
  sequence: Sequence;
  sequenceId?: string;
  graph?: SequenceGraph;
  csv: string;
  importId: string;
  skipInvalid?: boolean;
};

export type AddPeopleInput = { csv: string; importId: string; skipInvalid?: boolean };

export type Summary = Omit<CreateInput, "csv" | "importId" | "skipInvalid" | "graph" | "sequenceId"> & {
  graph: SequenceGraph | null;
  sequenceId?: string;
  id: string;
  paused: boolean;
  automationEnabled: boolean;
  stoppedAt: string | null;
  supported: boolean;
  total: number;
  due: number;
  replies: number;
  requested: number;
  accepted: number;
  messaged: number;
  pending: number;
  interested: number;
};

export type OutreachTargets = {
  requests: number;
  messages: number;
  requestsSent: number;
  messagesSent: number;
  tasksDone: number;
  window: "rolling24h";
};

export type HistoryItem = {
  event: Event;
  step: Step;
  at: string;
  subject: string;
  body: string;
  nodeId?: string;
  /** Set when `at` was entered by the operator rather than being the moment of recording. */
  recordedAt?: string;
  note?: string;
  link?: string;
  sentiment?: Sentiment;
  /** Matched from a LinkedIn export, so `at` is when it was imported. */
  synced?: true;
  /** How this got recorded: "automated" if the platform's own browser sent it, "reconciled" if it was
   * discovered already done on LinkedIn (sent by hand, or by a prior attempt). Unset means a manual confirm. */
  via?: "automated" | "reconciled";
  /** Where the person was before, so the latest record can be undone. */
  prev?: { step: Step; dueAt: string; activeNodeId: string | null; connected: boolean };
};

export type Person = Prospect & {
  id: string;
  step: Step;
  activeNodeId?: string | null;
  dueAt: string;
  version: number;
  blocked: boolean;
  leadId: string | null;
  history: HistoryItem[];
  handedOffAt: string | null;
  /** The last unattended send attempt's error, if it failed — cleared once a later attempt succeeds. */
  automationError: string | null;
};

export type Workspace = {
  now: number;
  campaigns: Summary[];
  selected: Summary | null;
  people: Person[];
  imports: { id: string; fileName: string }[];
  identity: { name: string; email: string } | null;
  oauthConfigured: boolean;
  session: import("@/server/linkedin-session").SessionStatus | null;
  targets: OutreachTargets;
  sequences: SavedSequence[];
};

export type RecordInput = {
  id: string;
  version: number;
  event: Event;
  subject?: string;
  body?: string;
  at?: string;
  note?: string;
  link?: string;
  sentiment?: Sentiment;
};

export type DetailsInput = { id: string; version: number; index: number; note: string; link: string; sentiment?: Sentiment };
export type BulkInput = { campaignId: string; nodeId: string; event: Event; people: { id: string; version: number }[] };

export type SavedSequence = { id: string; name: string; sequence: Sequence; graph: SequenceGraph; updatedAt: string };
export type { SequenceGraph, SequenceNode };
