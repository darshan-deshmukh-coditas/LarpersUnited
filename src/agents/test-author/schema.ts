/** The test author's output (M08.05): the files to seal, each with the criteria it covers. */
import { z } from "zod";

/** `api/<name>.test.ts` (Supertest) or `ui/<name>.spec.ts` (Playwright). */
export const SEALED_PATH = /^(?:api\/[A-Za-z0-9._-]+\.test\.ts|ui\/[A-Za-z0-9._-]+\.spec\.ts)$/;

export const TestFileSchema = z.object({
  path: z.string().regex(SEALED_PATH, "path must be api/<name>.test.ts or ui/<name>.spec.ts"),
  content: z.string().min(1),
  criteria: z.array(z.string().regex(/^AC-\d+$/)).min(1),
});
export type TestFile = z.infer<typeof TestFileSchema>;

export const TestAuthorOutputSchema = z.object({ files: z.array(TestFileSchema).min(1) });
export type TestAuthorOutput = z.infer<typeof TestAuthorOutputSchema>;
