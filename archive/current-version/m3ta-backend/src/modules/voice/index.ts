import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import {
  grantConsentBody,
  startVoiceSessionBody,
  synthesizeAudioBody,
  transcribeAudioBody,
  VoiceService,
  voiceTurnBody,
  type AudioConsentRow,
  type VoiceSessionRow,
} from './service.js';

export type { AudioConsentRow, VoiceSessionRow } from './service.js';

export interface VoiceApi {
  hasConsent(studentId: string): Promise<boolean>;
}

export interface VoiceModule {
  readonly api: VoiceApi;
  registerRoutes(app: FastifyInstance): void;
}

export function createVoice(deps: { db: Db; limiter: RateLimiter; guard: Guard }): VoiceModule {
  const service = new VoiceService(deps.db, deps.limiter);
  return {
    api: {
      hasConsent: (studentId) => service.hasConsent(studentId),
    },
    registerRoutes(app) {
      const student = { preHandler: deps.guard('student') };

      // Get consent status
      app.get('/api/voice/consent', student, async (request) => {
        return service.getConsent(principalOf(request).userId);
      });

      // Grant or update parental/guardian consent
      app.post('/api/voice/consent', student, async (request) => {
        const body = parse(grantConsentBody, request.body);
        const ip = request.ip ?? '127.0.0.1';
        return service.setConsent(principalOf(request).userId, ip, body);
      });

      // Start voice tutoring session (checks consent!)
      app.post('/api/voice/sessions/start', student, async (request) => {
        const body = parse(startVoiceSessionBody, request.body);
        return service.startSession(principalOf(request).userId, body);
      });

      // Voice conversation turn
      app.post('/api/voice/sessions/:id/turn', student, async (request) => {
        const params = parse(z.object({ id: z.string().uuid() }), request.params);
        const body = parse(voiceTurnBody, request.body);
        return service.turn(principalOf(request).userId, params.id, body);
      });

      // End voice session
      app.post('/api/voice/sessions/:id/end', student, async (request) => {
        const params = parse(z.object({ id: z.string().uuid() }), request.params);
        return service.endSession(principalOf(request).userId, params.id);
      });

      // Speech-to-Text (STT)
      app.post('/api/voice/transcribe', student, async (request) => {
        const body = parse(transcribeAudioBody, request.body);
        return service.transcribe(principalOf(request).userId, body);
      });

      // Text-to-Speech (TTS)
      app.post('/api/voice/synthesize', student, async (request) => {
        const body = parse(synthesizeAudioBody, request.body);
        return service.synthesize(principalOf(request).userId, body);
      });
    },
  };
}
