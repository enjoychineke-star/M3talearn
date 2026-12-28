import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import {
  confirmMathBody,
  solveImageQuestionBody,
  uploadFileBody,
  UploadsService,
  type MathTranscriptionRow,
  type PdfSummaryRow,
  type UploadedFileRow,
} from './service.js';

export type { MathTranscriptionRow, PdfSummaryRow, UploadedFileRow } from './service.js';

export interface UploadsApi {
  fileCount(userId: string): Promise<number>;
}

export interface UploadsModule {
  readonly api: UploadsApi;
  registerRoutes(app: FastifyInstance): void;
}

export function createUploads(deps: { db: Db; guard: Guard }): UploadsModule {
  const service = new UploadsService(deps.db);
  return {
    api: {
      fileCount: async (userId) => {
        const rows = await deps.db.query<{ count: number }>(
          'SELECT count(*)::int AS count FROM uploaded_files WHERE user_id = $1',
          [userId],
        );
        return rows[0]?.count ?? 0;
      },
    },
    registerRoutes(app) {
      const student = { preHandler: deps.guard('student') };

      // 1. Upload file (PDF or image)
      app.post('/api/uploads', student, async (request) => {
        const body = parse(uploadFileBody, request.body);
        return service.uploadFile(principalOf(request).userId, body);
      });

      // 2. Summarize uploaded PDF
      app.post('/api/uploads/:fileId/summarize-pdf', student, async (request) => {
        const params = parse(z.object({ fileId: z.string().uuid() }), request.params);
        return service.summarizePdf(principalOf(request).userId, params.fileId);
      });

      // 3. Transcribe handwritten math (extracts OCR, stops for confirmation)
      app.post('/api/uploads/:fileId/transcribe-handwriting', student, async (request) => {
        const params = parse(z.object({ fileId: z.string().uuid() }), request.params);
        return service.transcribeHandwriting(principalOf(request).userId, params.fileId);
      });

      // 4. Student confirms what was read before solving
      app.post('/api/uploads/math/:id/confirm', student, async (request) => {
        const params = parse(z.object({ id: z.string().uuid() }), request.params);
        const body = parse(confirmMathBody, request.body);
        return service.confirmMath(principalOf(request).userId, params.id, body);
      });

      // 5. Solves math ONLY after confirmation
      app.post('/api/uploads/math/:id/solve', student, async (request) => {
        const params = parse(z.object({ id: z.string().uuid() }), request.params);
        return service.solveMath(principalOf(request).userId, params.id);
      });

      // 6. Image Question Solver (extracts questions from textbook/past paper photos and solves)
      app.post('/api/uploads/:fileId/solve-image-question', student, async (request) => {
        const params = parse(z.object({ fileId: z.string().uuid() }), request.params);
        const body = parse(solveImageQuestionBody, request.body ?? {});
        return service.solveImageQuestion(principalOf(request).userId, params.fileId, body);
      });

      // 7. Document Analysis (analyzes syllabuses, exam past papers, and lecture notes)
      app.post('/api/uploads/:fileId/analyze-document', student, async (request) => {
        const params = parse(z.object({ fileId: z.string().uuid() }), request.params);
        return service.analyzeDocument(principalOf(request).userId, params.fileId);
      });

      // Canonical REST /api/files endpoints
      app.post('/api/files', student, async (request) => {
        const body = parse(uploadFileBody, request.body);
        return service.uploadFile(principalOf(request).userId, body);
      });
      app.post('/api/files/:fileId/summarize-pdf', student, async (request) => {
        const params = parse(z.object({ fileId: z.string().uuid() }), request.params);
        return service.summarizePdf(principalOf(request).userId, params.fileId);
      });
      app.post('/api/files/:fileId/transcribe-handwriting', student, async (request) => {
        const params = parse(z.object({ fileId: z.string().uuid() }), request.params);
        return service.transcribeHandwriting(principalOf(request).userId, params.fileId);
      });
      app.post('/api/files/math/:id/confirm', student, async (request) => {
        const params = parse(z.object({ id: z.string().uuid() }), request.params);
        const body = parse(confirmMathBody, request.body);
        return service.confirmMath(principalOf(request).userId, params.id, body);
      });
      app.post('/api/files/math/:id/solve', student, async (request) => {
        const params = parse(z.object({ id: z.string().uuid() }), request.params);
        return service.solveMath(principalOf(request).userId, params.id);
      });
      app.post('/api/files/:fileId/solve-image-question', student, async (request) => {
        const params = parse(z.object({ fileId: z.string().uuid() }), request.params);
        const body = parse(solveImageQuestionBody, request.body ?? {});
        return service.solveImageQuestion(principalOf(request).userId, params.fileId, body);
      });
      app.post('/api/files/:fileId/analyze-document', student, async (request) => {
        const params = parse(z.object({ fileId: z.string().uuid() }), request.params);
        return service.analyzeDocument(principalOf(request).userId, params.fileId);
      });
    },
  };
}
