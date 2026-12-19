import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Client, LearningRepository, Lesson } from '@hq/core';

/** Proposte di lezioni su file JSON (modalità simulata): niente Supabase, ma le proposte non si perdono. */
export class FileLessonStore implements Pick<LearningRepository, 'proposeLesson'> {
  private readonly filePath: string | null;
  private lessons: Lesson[] = [];

  constructor(filePath: string | null = null) {
    this.filePath = filePath;
    if (filePath && existsSync(filePath))
      this.lessons = JSON.parse(readFileSync(filePath, 'utf8')) as Lesson[];
  }

  async proposeLesson(
    input: Omit<Lesson, 'id' | 'createdAt' | 'status' | 'decidedBy' | 'decidedAt'>,
  ): Promise<Lesson> {
    const lesson: Lesson = {
      ...input,
      id: randomUUID(),
      status: 'proposed',
      decidedBy: null,
      decidedAt: null,
      createdAt: new Date().toISOString(),
    };
    this.lessons.push(lesson);
    if (this.filePath) {
      mkdirSync(dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.lessons, null, 2));
      renameSync(tmp, this.filePath);
    }
    return lesson;
  }

  all(): Lesson[] {
    return [...this.lessons];
  }
}

/** Elenco clienti fisso (per il controllo di privacy in modalità simulata). */
export function staticClients(clients: Array<Pick<Client, 'name' | 'slug' | 'website'>>) {
  return { list: async () => clients as Client[] };
}
