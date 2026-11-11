// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BranchCombobox } from '../../webview/src/BranchCombobox';

afterEach(cleanup);

it.each(['', '   '])('hides suggestions when input is cleared to %j and allows reopening them', (emptyValue) => {
  function Fixture() {
    const [value, setValue] = useState('');
    return <BranchCombobox branches={['main', 'release']} value={value} disabled={false} onChange={setValue} />;
  }
  render(<Fixture />);
  const input = screen.getByRole('combobox');
  fireEvent.change(input, { target: { value: 'ma' } });
  expect(screen.getByRole('option', { name: 'main' })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: 'release' })).not.toBeInTheDocument();
  fireEvent.change(input, { target: { value: emptyValue } });
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  expect(input).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(screen.getByRole('button', { name: 'Show target branches' }));
  expect(screen.getAllByRole('option')).toHaveLength(2);
  fireEvent.change(input, { target: { value: 'rel' } });
  expect(screen.getByRole('option', { name: 'release' })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: 'main' })).not.toBeInTheDocument();
});

it.each(['ArrowDown', 'ArrowUp'])('selects a branch with %s and Enter without submitting the form', (key) => {
  const onChange = vi.fn();
  const onSubmit = vi.fn((event) => event.preventDefault());
  render(<form onSubmit={onSubmit}>
    <BranchCombobox branches={['feature/log', 'main', 'release']} value="" disabled={false} onChange={onChange} />
  </form>);
  const input = screen.getByRole('combobox');
  fireEvent.keyDown(input, { key });
  const selected = key === 'ArrowDown' ? 'feature/log' : 'release';
  expect(screen.getByRole('option', { name: selected })).toHaveAttribute('aria-selected', 'true');
  expect(input).toHaveAttribute('aria-activedescendant', screen.getByRole('option', { name: selected }).id);
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(onChange).toHaveBeenCalledWith(selected);
  expect(onSubmit).not.toHaveBeenCalled();
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
});

it('closes suggestions when focus moves outside the control', () => {
  render(<>
    <BranchCombobox branches={['main']} value="" disabled={false} onChange={vi.fn()} />
    <button type="button">Cancel</button>
  </>);
  fireEvent.click(screen.getByRole('button', { name: 'Show target branches' }));
  expect(screen.getByRole('listbox')).toBeInTheDocument();
  fireEvent.blur(screen.getByRole('combobox'), { relatedTarget: screen.getByRole('button', { name: 'Cancel' }) });
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
});
