// Markdown files are bundled as plain strings (turbopack.rules["*.md"] in next.config.ts).
declare module "*.md" {
  const content: string;
  export default content;
}
