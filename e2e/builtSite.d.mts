export const FOLDER: string;
export function buildApp(): string;
export function buildWithTitle(folder: string, title: string): string;
export function removeBuild(folder: string): void;
export class Site {
  constructor(root: string);
  /** The folder it serves; may be changed while it runs. */
  root: string;
  readonly url: string;
  readonly requests: string[];
  start(): Promise<void>;
  stop(): Promise<void>;
}
