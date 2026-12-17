import { action, createLibrary, defineAction, defineComponent } from '@openuidev/lang-core';
import { z } from 'zod/v4';

/*
 * The "Ask Snapfall" vocabulary, without renderers. The server (prompt, parser, validator) and the
 * browser (lib/ask/library.tsx) both import this file, so the model, the validator and the screen
 * agree on one set of components.
 *
 * Generated programs carry references only ("J1", "POOL"). Every figure is looked up by the host in
 * the facts that lib/ask/facts.ts computed with the dashboard's own chain readers.
 */

export const NOTE_TONES = ['info', 'warn', 'ok'] as const;
export type NoteTone = (typeof NOTE_TONES)[number];

export const MAX_BLOCKS = 4;
export const MAX_NOTE_CHARS = 160;
export const MAX_TITLE_CHARS = 60;

/** Both actions only open an existing read-only page. Nothing here moves money, signs or writes. */
export const openJobAction = defineAction({
  name: 'OpenJob',
  description: 'Open the existing read-only job detail page for one job. Navigation only.',
  params: z.object({ jobRef: z.string().describe('A job reference from the request, such as J1') }),
});

export const openFloatAction = defineAction({
  name: 'OpenFloat',
  description: 'Open the existing read-only capital pool page. Navigation only.',
  params: z.object({ poolRef: z.string().describe('The pool reference from the request, POOL') }),
});

export const ASK_ACTIONS = [openJobAction, openFloatAction];
export const ACTION_NAMES = ['OpenJob', 'OpenFloat'] as const;
export type AskActionName = (typeof ACTION_NAMES)[number];

const jobRef = z.string().describe('A job reference from the request, such as J1');

export const noteProps = z.object({
  text: z.string().describe('One plain sentence of guidance, at most 160 characters, with no digits, amounts or addresses'),
  tone: z.enum(NOTE_TONES).optional().describe('info, warn or ok'),
});

export const jobStatusProps = z.object({
  jobRef,
  onOpen: action().optional().describe('@OpenJob with the same job reference'),
});

export const settlementWaterfallProps = z.object({ jobRef });
export const budgetBarProps = z.object({ jobRef });
export const advanceCardProps = z.object({ jobRef });
export const expenseTableProps = z.object({ jobRef });

export const poolTilesProps = z.object({
  poolRef: z.string().describe('The pool reference from the request, POOL'),
  onOpen: action().optional().describe('@OpenFloat with the pool reference'),
});

export const DESCRIPTIONS = {
  Answer: 'The single root of an answer. Holds one to four blocks in reading order.',
  Note: 'One short sentence that tells the reader what matters. Never repeats figures.',
  JobStatus: 'Where one job is in its lifecycle on chain: funded, in progress, delivered, accepted or ended.',
  SettlementWaterfall: 'How one job’s escrow divides on acceptance: the capital pool is repaid first, the operator gets the rest.',
  BudgetBar: 'How much of one job’s operating budget is already recorded on chain.',
  AdvanceCard: 'The advance the capital pool fronted for one job, its fee, and what is owed back.',
  ExpenseTable: 'The expenses of one job. The on-chain total is shown; per-expense rows need the operator daemon.',
  PoolTiles: 'The capital pool: assets, amount lent out, utilisation against its cap, losses and pause state.',
} as const;

const NoteSpec = defineComponent({ name: 'Note', description: DESCRIPTIONS.Note, props: noteProps, component: null });
const JobStatusSpec = defineComponent({ name: 'JobStatus', description: DESCRIPTIONS.JobStatus, props: jobStatusProps, component: null });
const SettlementWaterfallSpec = defineComponent({
  name: 'SettlementWaterfall',
  description: DESCRIPTIONS.SettlementWaterfall,
  props: settlementWaterfallProps,
  component: null,
});
const BudgetBarSpec = defineComponent({ name: 'BudgetBar', description: DESCRIPTIONS.BudgetBar, props: budgetBarProps, component: null });
const AdvanceCardSpec = defineComponent({ name: 'AdvanceCard', description: DESCRIPTIONS.AdvanceCard, props: advanceCardProps, component: null });
const ExpenseTableSpec = defineComponent({ name: 'ExpenseTable', description: DESCRIPTIONS.ExpenseTable, props: expenseTableProps, component: null });
const PoolTilesSpec = defineComponent({ name: 'PoolTiles', description: DESCRIPTIONS.PoolTiles, props: poolTilesProps, component: null });

export const answerProps = z.object({
  title: z.string().describe('A short heading for the answer, with no digits, amounts or addresses'),
  blocks: z
    .array(
      z.union([
        NoteSpec.ref,
        JobStatusSpec.ref,
        SettlementWaterfallSpec.ref,
        BudgetBarSpec.ref,
        AdvanceCardSpec.ref,
        ExpenseTableSpec.ref,
        PoolTilesSpec.ref,
      ]),
    )
    .describe('One to four blocks in reading order, the most useful first'),
});

const AnswerSpec = defineComponent({ name: 'Answer', description: DESCRIPTIONS.Answer, props: answerProps, component: null });

export const COMPONENT_NAMES = [
  'Answer',
  'Note',
  'JobStatus',
  'SettlementWaterfall',
  'BudgetBar',
  'AdvanceCard',
  'ExpenseTable',
  'PoolTiles',
] as const;
export type ComponentName = (typeof COMPONENT_NAMES)[number];

/** Renderer-free library: the prompt and the JSON schema for the parser. */
export const askSpec = createLibrary({
  root: 'Answer',
  components: [
    AnswerSpec,
    NoteSpec,
    JobStatusSpec,
    SettlementWaterfallSpec,
    BudgetBarSpec,
    AdvanceCardSpec,
    ExpenseTableSpec,
    PoolTilesSpec,
  ],
  actions: ASK_ACTIONS,
});
