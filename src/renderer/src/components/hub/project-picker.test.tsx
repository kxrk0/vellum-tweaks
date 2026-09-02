import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { ProjectPicker } from './ProjectPicker';
import { useProjects } from '@/stores/projects';
import type { Project } from '@shared/types';

/**
 * The welcome screen without a repository: the known repositories as rows,
 * the door to a new one last. Never a folder that is not a project.
 */
const project = (id: string, name: string, workspaceRoot: string | null): Project =>
  ({ id, name, workspaceRoot, workspaceId: id, createdAt: 1, updatedAt: 1 }) as unknown as Project;

beforeEach(() => {
  cleanup();
});

describe('ProjectPicker', () => {
  it('lists every repository with a root, name in ink and the parent folder beside it', () => {
    useProjects.setState({
      projects: [project('1', 'vellum', 'C:\\Users\\oguz\\Desktop\\vellum'), project('2', 'shopify', '/home/o/work/shopify')],
    });
    render(<ProjectPicker />);
    expect(screen.getByText('vellum')).toBeTruthy();
    expect(screen.getByText('C:/Users/oguz/Desktop')).toBeTruthy();
    expect(screen.getByText('shopify')).toBeTruthy();
    expect(screen.getByText('home/o/work')).toBeTruthy();
    expect(screen.getByText('Open a folder…')).toBeTruthy();
  });

  it('skips a project with no folder — there is nothing to open', () => {
    useProjects.setState({ projects: [project('1', 'notes', null)] });
    render(<ProjectPicker />);
    expect(screen.queryByText('notes')).toBeNull();
    expect(screen.getByText('No repositories yet')).toBeTruthy();
  });

  it('always offers the door to a new folder', () => {
    useProjects.setState({ projects: [] });
    render(<ProjectPicker />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });
});
