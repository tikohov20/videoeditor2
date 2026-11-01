import { ProjectRepository } from '../storage/projectRepository';

/** App-wide repository instance (IndexedDB). */
export const repository = new ProjectRepository();
