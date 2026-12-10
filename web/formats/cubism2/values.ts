export type Id = { getString(): string };
export const name = (value: string): Id => ({ getString: () => value });
export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
