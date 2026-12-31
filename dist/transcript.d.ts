import * as fs from 'fs';
import type { TranscriptData } from './types.js';
export declare function parseTranscript(transcriptPath: string, budgetMs?: number): Promise<TranscriptData>;
export declare function _setCreateReadStreamForTests(impl: typeof fs.createReadStream | null): void;
//# sourceMappingURL=transcript.d.ts.map