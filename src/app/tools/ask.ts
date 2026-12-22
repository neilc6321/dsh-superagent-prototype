/** The ask tool: a human question as one atomic action — attention, a comment on the ticket conversation, and a bus question. */
import { randomUUID } from "node:crypto"
import { z } from "zod"
import { liveTicket, type EngineForExecutor, type Ticket } from "../../core/index.ts"
import type { Store } from "../store.ts"
import type { Outbox } from "../outbox.ts"
import { reportRelay } from "../notices.ts"
import type { Sessions } from "../sessions.ts"
import { tool, type Tool } from "./tool.ts"

export interface AskToolsHost {
  readonly engine: Pick<EngineForExecutor, "report">
  readonly store: Pick<Store, "tickets" | "atomic">
  readonly sessions: Pick<Sessions, "relay">
  readonly outbox: Pick<Outbox, "send">
}

/** Asks a person one concrete question: records the attention, comments on the ticket conversation and marks the comment as a question for the bus. */
export function askTool(host: AskToolsHost, ticket: Ticket): Tool {
  const ticketId = ticket.id
  return tool({
    name: "orchestrator_ask",
    description: "Ask a person one concrete question when the ticket cannot proceed without their decision. Posts the question as a comment in the ticket conversation and records it as the ticket attention.",
    schema: z.object({
      question: z.string().trim().min(1).max(1000).describe("The one question for the person."),
      comment: z.string().trim().min(1).max(10000).describe("The comment text posted in the ticket conversation; it must end with the question."),
    }).strict(),
    execute: async args => {
      const current = host.store.tickets.get(ticketId)
      if (!current || !liveTicket(current)) throw new Error("Ticket ended; do not ask")
      const channel = current.channels.find(c => c.source === "github") ?? current.channels[0]
      if (!channel) throw new Error("This ticket has no conversation to post the question in")
      const report = { state: "progress" as const, summary: args.comment, question: args.question }
      return host.store.atomic(() => {
        const updated = host.engine.report(ticketId, report)
        const relay = reportRelay(updated, report)
        if (relay) host.sessions.relay(relay.id, relay.text)
        host.outbox.send({ id: randomUUID(), channel, text: args.comment, kind: "reply", ticketId, intent: "question", question: args.question })
        return { asked: true, question: args.question }
      })
    },
  })
}
