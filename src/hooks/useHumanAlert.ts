import { useCallback, useEffect, useRef, useState } from 'react';
import type { DetectionRecord } from '../types/disaster';

export interface HumanAlertSettings {
  enabled: boolean;
  volume: number;
  confidenceThreshold: number;
  cooldownSec: number;
}

export function useHumanAlert(detections: DetectionRecord[], missionId: string | null) {
  const [settings, setSettings] = useState<HumanAlertSettings>({
    enabled: true,
    volume: 0.45,
    confidenceThreshold: 0.35,
    cooldownSec: 12,
  });

  const [hasUserInteracted, setHasUserInteracted] = useState(false);
  const [lastTriggeredAt, setLastTriggeredAt] = useState<string | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastBeepMsRef = useRef<number>(0);
  const alertedMissionKeysRef = useRef<Set<string>>(new Set());

  // Track genuine user interaction so Web Audio API only plays after interaction
  useEffect(() => {
    const markInteracted = () => setHasUserInteracted(true);
    window.addEventListener('pointerdown', markInteracted, { once: true });
    window.addEventListener('keydown', markInteracted, { once: true });
    return () => {
      window.removeEventListener('pointerdown', markInteracted);
      window.removeEventListener('keydown', markInteracted);
    };
  }, []);

  const playBeep = useCallback(
    (vol: number) => {
      if (typeof window === 'undefined') return;
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }

      const now = ctx.currentTime;
      const beepTimes = [0, 0.22];
      for (const offset of beepTimes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, now + offset);
        gain.gain.setValueAtTime(0.001, now + offset);
        gain.gain.exponentialRampToValueAtTime(Math.max(0.02, Math.min(1, vol)) * 0.35, now + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.16);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 0.17);
      }
    },
    []
  );

  const qualifiedHumans = detections.filter(
    (d) =>
      d.object_class === 'person' &&
      d.source === 'yolo-onnx' &&
      d.verification_status !== 'rejected' &&
      d.confidence >= settings.confidenceThreshold
  );

  useEffect(() => {
    if (!missionId || !settings.enabled || !hasUserInteracted) return;
    if (qualifiedHumans.length === 0) return;

    const triggerKey = `${missionId}:${qualifiedHumans.map((h) => h.id).join(',')}`;
    if (alertedMissionKeysRef.current.has(triggerKey)) return;

    const nowMs = Date.now();
    if (nowMs - lastBeepMsRef.current < settings.cooldownSec * 1000) return;

    alertedMissionKeysRef.current.add(triggerKey);
    lastBeepMsRef.current = nowMs;
    playBeep(settings.volume);
    setLastTriggeredAt(new Date().toISOString());
  }, [missionId, qualifiedHumans, settings, hasUserInteracted, playBeep]);

  const triggerManualTest = useCallback(() => {
    setHasUserInteracted(true);
    playBeep(settings.volume);
  }, [playBeep, settings.volume]);

  return {
    settings,
    setSettings,
    hasUserInteracted,
    qualifiedHumans,
    lastTriggeredAt,
    triggerManualTest,
  };
}
