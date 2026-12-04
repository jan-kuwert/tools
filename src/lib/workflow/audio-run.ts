import { replaceExt, throwIfAborted, UserError } from '../tool';
import { audioCatalog } from './audio-catalog';
import type { Step } from './types';

function secondsPair(value: unknown, label: string): [number, number] {
  const parts = typeof value === 'string' ? value.split(',').map(p => p.trim()) : [];
  if (parts.length !== 2 || parts.some(p => !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(p) || !Number.isFinite(Number(p)))) {
    throw new UserError(`${label}: enter two non-negative numbers separated by a comma.`);
  }
  return [Number(parts[0]), Number(parts[1])];
}

/** `confirmed`: the user already agreed to upload every file for cloud steps. */
export async function runAudio(files: File[], step: Step, signal: AbortSignal, confirmed = false): Promise<File[]> {
  throwIfAborted(signal);
  if (!Object.hasOwn(audioCatalog, step.action)) throw new UserError('Unknown audio step.');
  const { field, cloud } = audioCatalog[step.action];
  if (files.length !== 1) throw new UserError('This step needs one audio file at a time.');
  const file = files[0];
  const mb = cloud ? 30 : 200;
  if (!file.size) throw new UserError(`“${file.name}” is empty.`);
  if (file.size > mb * 1024 * 1024) throw new UserError(`“${file.name}” exceeds the ${mb} MB audio limit.`);
  const value = step.value ?? field?.initial;
  if (field?.options && (typeof value !== 'string' || !field.options.includes(value))) {
    throw new UserError(`Choose an audio format: ${field.options.join(', ')}.`);
  }

  if (cloud) {
    const { API_URL, uploadForResult } = await import('../api');
    if (!API_URL) throw new UserError('The cloud service is not configured on this site.');
    throwIfAborted(signal);
    if (!confirmed && !window.confirm(`Upload “${file.name}” to export as ${value} on the server in Belgium (EU)? Files are not intentionally retained after processing. Request metadata may be logged.`)) {
      throw new UserError('Upload declined. No file was sent.');
    }
    const ext = String(value).toLowerCase();
    const blob = await uploadForResult(`/v1/audio/convert?format=${ext}`, file.slice(0, file.size, 'application/octet-stream'), {
      signal,
      messages: {
        413: 'The file exceeds the 30 MB cloud limit.',
        415: 'The server could not decode this file as audio.',
        422: 'The server rejected the audio. Check that it is no longer than 60 minutes.',
      },
    });
    throwIfAborted(signal);
    return [new File([blob], replaceExt(file.name, ext), { type: blob.type })];
  }

  const { probeAudio, MAX_SECONDS, TOO_LONG, planOutput, decodeAudio, applyEdit, encodeWav, encodeLossy } = await import('../audio');
  const info = await probeAudio(file);
  throwIfAborted(signal);
  if (info.duration !== undefined && info.duration > MAX_SECONDS) throw new UserError(TOO_LONG);
  const format = step.action === 'audioConvert' ? (value === 'MP3' ? 'mp3' : value === 'OGG' ? 'ogg' : 'wav') : 'wav';
  const plan = planOutput(info, format, 'match');
  let channels = await decodeAudio(file, plan.sampleRate);
  throwIfAborted(signal);
  const duration = channels[0].length / plan.sampleRate;
  const edit = { start: 0, end: duration, remove: false, fadeIn: 0, fadeOut: 0 };
  switch (step.action) {
    case 'audioTrim':
    case 'audioCut':
      [edit.start, edit.end] = secondsPair(value, field!.label);
      if (edit.end > duration || Math.round(edit.start * plan.sampleRate) >= Math.round(edit.end * plan.sampleRate)) {
        throw new UserError(`Select at least one sample within the audio (${duration.toFixed(3)} seconds).`);
      }
      edit.remove = step.action === 'audioCut';
      channels = applyEdit(channels, plan.sampleRate, edit);
      break;
    case 'audioFade':
      [edit.fadeIn, edit.fadeOut] = secondsPair(value, field!.label);
      if (edit.fadeIn + edit.fadeOut > duration) throw new UserError('The fades together are longer than the audio.');
      channels = applyEdit(channels, plan.sampleRate, edit);
      break;
    case 'audioSilence': {
      const { detectSilence } = await import('../waveform');
      const silence = await detectSilence(channels, plan.sampleRate, { signal });
      throwIfAborted(signal);
      if (silence) channels = applyEdit(channels, plan.sampleRate, { ...edit, start: silence.lead, end: duration - silence.trail });
      break;
    }
  }
  const blob = format === 'wav' ? encodeWav(channels, plan.sampleRate) : await encodeLossy(
    channels, plan, format === 'mp3' ? (await import('wasm-media-encoders/wasm/mp3?url')).default
      : (await import('wasm-media-encoders/wasm/ogg?url')).default,
    signal, () => {},
  );
  throwIfAborted(signal);
  return [new File([blob], replaceExt(file.name, format), { type: blob.type })];
}
