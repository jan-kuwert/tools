import { actions, type Recipe, type Step } from './workflow';
import { executeWorkflow, type BatchEvents } from './workflow/execute';
import { detectFormat } from './workflow/detect';

async function transform(files: File[], step: Step, signal: AbortSignal, confirmed: boolean) {
  // The execution engine checks the actual bytes of every output against outputType.
  if (step.action === 'checkType') return files;
  switch (actions[step.action].module) {
    case 'images':
    case 'pdf': return (await import('./workflow/media-run')).runMedia(files, step, signal, confirmed);
    case 'audio': return (await import('./workflow/audio-run')).runAudio(files, step, signal, confirmed);
    case 'files': return (await import('./workflow/files-run')).runFiles(files, step, signal);
    case 'text':
    case 'colors':
    case 'gpx': return (await import('./workflow/docs-run')).runDocs(files, step, signal);
  }
}

/** `cloudConfirmed`: the user agreed up front to upload the files for every cloud step, so steps don't ask per file. */
export function runBatch(files: File[], workflow: Recipe, signal: AbortSignal, events: BatchEvents, cloudConfirmed = false) {
  return executeWorkflow(files, workflow, signal, events, detectFormat, (f, step, s) => transform(f, step, s, cloudConfirmed));
}
