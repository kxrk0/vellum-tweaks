import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { ProjectSwitch, initialOf } from './ProjectSwitch';
import { useProjects } from '@/stores/projects';
import { useChat } from '@/stores/chat';
import type { Project } from '@shared/types';

/**
 * The project switch under the composer: a pill naming the bound repository
 * by its initial, a menu with a search box, every repository that has a
 * folder, a check on the bound one, and the door to a new folder last.
 */
const project = (id: string, name: string, workspaceRoot: string | null): Project =>
  ({ id, name, workspaceRoot, workspaceId: id, createdAt: 1, updatedAt: 1 }) as unknown as Project;

beforeEach(() => {
  cleanup();
  useProjects.setState({
    projects: [
      project('1', 'vellum', 'C:\\Users\\oguz\\Desktop\\vellum'),
      project('2', 'shopify', '/home/o/work/shopify'),
      project('3', 'notes', null),
    ],
  });
  useChat.setState({ workspaceRoot: '/home/o/work/shopify' });
});

describe('ProjectSwitch', () => {
  it('names the bound repository by its initial and name', () => {
    render(<ProjectSwitch />);
    const pill = screen.getByRole('button', { expanded: false });
    expect(pill.textContent).toBe('Sshopify');
  });

  it('asks for a project when nothing is bound', () => {
    useChat.setState({ workspaceRoot: null });
    render(<ProjectSwitch />);
    expect(screen.getByText('Choose a project')).toBeTruthy();
  });

  it('opens a searchable list of the repositories that have a folder, the bound one checked', () => {
    render(<ProjectSwitch />);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    const options = screen.getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['vellum', 'shopify']);
    expect(options[1]?.getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByText('notes')).toBeNull();
    fireEvent.change(screen.getByPlaceholderText('Search projects'), { target: { value: 'vel' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByText('Add project')).toBeTruthy();
    expect(screen.getByText('Don’t work in a project')).toBeTruthy();
  });

  it('closes on Escape', () => {
    render(<ProjectSwitch />);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    fireEvent.keyDown(screen.getByPlaceholderText('Search projects'), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('takes the first letter, upper-cased, and a dot for nothing', () => {
    expect(initialOf('wootch-app')).toBe('W');
    expect(initialOf('  ')).toBe('·');
  });
});
