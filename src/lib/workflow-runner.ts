import { actions, type Recipe, type Step } from './workflow';
import { executeWorkflow, type BatchEvents } from './workflow/execute';
import { detectFormat } from './workflow/detect';

async function transform(files: File[], step: Step, signal: AbortSignal) {
  // The execution engine checks the actual bytes of every output against outputType.
  if (step.action === 'checkType') return files;
  switch (actions[step.action].module) {
    case 'images':
    case 'pdf': return (await import('./workflow/media-run')).runMedia(files, step, signal);
    case 'audio': return (await import('./workflow/audio-run')).runAudio(files, step, signal);
    case 'files': return (await import('./workflow/files-run')).runFiles(files, step, signal);
    case 'text':
    case 'colors':
    case 'gpx': return (await import('./workflow/docs-run')).runDocs(files, step, signal);
  }
}

export function runBatch(files: File[], workflow: Recipe, signal: AbortSignal, events: BatchEvents) {
  return executeWorkflow(files, workflow, signal, events, detectFormat, transform);
}
