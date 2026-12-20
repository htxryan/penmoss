import { describe, expect, it } from 'vitest';
import { routeOf } from '../../src/tabs/route-of';
import { noteIdOfPath } from '../../src/tabs/state';

const ID = '01JB8Y0V5TQ0QW8KZ9C7N3F2XA';

describe('routeOf', () => {
  it('reads a note path with a #heading as the note, at that heading', () => {
    const { route, params, fragment } = routeOf(`/notes/${ID}#Watering%20Days`);
    expect(route).toEqual({ name: 'note', id: ID });
    expect(fragment).toBe('Watering Days');
    expect([...params]).toEqual([]);
  });

  it('keeps the query before a fragment', () => {
    const { route, params, fragment } = routeOf(`/notes/${ID}?task=3#Seeds`);
    expect(route).toEqual({ name: 'note', id: ID });
    expect(params.get('task')).toBe('3');
    expect(fragment).toBe('Seeds');
  });

  it('has no fragment without one', () => {
    expect(routeOf(`/notes/${ID}?heading=Seeds`).fragment).toBeNull();
  });
});

describe('noteIdOfPath', () => {
  it('reads the note of a path with a fragment', () => {
    expect(noteIdOfPath(`/notes/${ID}#Seeds`)).toBe(ID);
    expect(noteIdOfPath(`/notes/${ID}?heading=Seeds#x`)).toBe(ID);
  });
});
