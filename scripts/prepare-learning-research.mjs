import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import {
  LEARNING_RESEARCH_SOURCES,
  prepareLearningResearchRegistration,
} from '../server/learning-research-catalog.mjs';

// Offline inspection only: no fetch, SDK, environment secrets or upload command.
const args = process.argv.slice(2);
if (args.length === 0) console.log(JSON.stringify(prepareLearningResearchRegistration(), null, 2));
else if (args.length === 3 && args[0] === '--inspect-file') {
  const source = LEARNING_RESEARCH_SOURCES.find(row => row.id === args[1]);
  if (!source) throw Error('UNKNOWN_LEARNING_SOURCE');
  const bytes = await readFile(args[2]);
  if (bytes.length > 25 * 1024 * 1024 || bytes.subarray(0, 5).toString('ascii') !== '%PDF-')
    throw Error('INVALID_OR_OVERSIZED_PDF');
  console.log(
    JSON.stringify(
      {
        sourceId: source.id,
        edition: source.edition.id,
        bytes: bytes.length,
        computedSha256: createHash('sha256').update(bytes).digest('hex'),
        verifiedAgainstPublisher: false,
        registrationStatus: 'held',
        uploadAllowed: false,
        note: 'Computing a local hash does not verify the edition, grant reuse rights or approve a criterion.',
      },
      null,
      2,
    ),
  );
} else
  throw Error('Use no arguments, or --inspect-file SOURCE_ID PDF_PATH. This tool never uploads.');
