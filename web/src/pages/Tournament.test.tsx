import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { Route, Routes } from 'react-router-dom';
import { StaticRouter } from 'react-router-dom/server';
import { describe, expect, it } from 'vitest';
import Tournament from './Tournament';

describe('Tournament page', () => {
  it('renders the tournament route without a runtime initialization error', () => {
    const markup = renderToString(
      createElement(
        StaticRouter,
        { location: '/tournament/test' },
        createElement(
          Routes,
          null,
          createElement(Route, { path: '/tournament/:id', element: createElement(Tournament) })
        )
      )
    );

    expect(markup).toContain('Draft Roster');
  });
});
