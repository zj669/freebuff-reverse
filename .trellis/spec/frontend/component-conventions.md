# Component Conventions

> How to write React components. Props shape, variants, style colocation, accessibility.

---

## Three Component Tiers

| Tier | Folder | Allowed to know about | Examples |
|------|--------|----------------------|----------|
| **UI primitive** | `src/components/ui/` | Props + utils + types. No stores, no services, no router. | `Button`, `Card`, `Input`, `Modal`, `Select`, `ToggleSwitch`, `LoadingSpinner` |
| **Common widget** | `src/components/common/` | Stores, hooks, utils. May render UI primitives. | `NotificationContainer`, `ConfirmationModal`, `PageTransition`, `SplashScreen` |
| **Layout** | `src/components/layout/` | Router, stores, common widgets, UI primitives. | `MainLayout`, `Sidebar`, `TopBar` |

If you find yourself making a UI primitive subscribe to a store, it's not a primitive — promote it to `common/`.

---

## File Shape

```tsx
// src/components/ui/Button.tsx
import type { ButtonHTMLAttributes, PropsWithChildren } from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
type ButtonSize = 'md' | 'sm';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  loading?: boolean;
}

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  loading = false,
  className = '',
  disabled,
  ...rest
}: PropsWithChildren<ButtonProps>) {
  const classes = [
    'btn',
    `btn-${variant}`,
    size === 'sm' ? 'btn-sm' : '',
    fullWidth ? 'btn-full' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button className={classes} disabled={disabled || loading} {...rest}>
      {loading && <span className="loading-spinner" aria-hidden="true" />}
      {children !== undefined && children !== false && <span>{children}</span>}
    </button>
  );
}
```

### Required structure

1. **Named export, not default export.** The reference repo uses named exports throughout; default exports defeat IDE rename refactors.
2. **`PropsWithChildren<T>`** when the component accepts `children`. Don't redeclare `children: ReactNode` manually.
3. **Extend the native HTML attrs interface** (`ButtonHTMLAttributes<HTMLButtonElement>`, `InputHTMLAttributes<HTMLInputElement>`, etc.) and spread `...rest` so callers can pass `aria-*`, `data-*`, `onClick`, etc. without us redeclaring each one.
4. **Local literal-union types** for variants (`type ButtonVariant = 'primary' | ...`) — keeps the prop API discoverable in the same file. Don't reach for an enum.
5. **Default values via destructuring**, not `defaultProps` (deprecated in React 19).
6. **className composition** through a `.filter(Boolean).join(' ')` array — don't pull in `classnames`/`clsx` for the simple case.

---

## Props Shape Rules

| Rule | Example |
|------|---------|
| Boolean props default to `false` and use positive phrasing | `loading`, `fullWidth`, `selected` — NOT `notLoading`, `notFullWidth` |
| Variant props use literal-union strings, never numbers/booleans | `variant: 'primary' \| 'danger'` — NOT `isPrimary?: boolean` |
| Event handler names match DOM events when wrapping native elements | `onClick`, `onChange` — NOT `handleClick` |
| Custom event handler names start with `on` | `onConfirm`, `onSelect`, `onSubmit` |
| Render-prop / slot props use `ReactNode` (or `ReactElement` if exactly one element required) | `title?: ReactNode`, `extra?: ReactNode` (see `Card`) |
| Render callbacks use `(item) => ReactNode` | `renderItem?: (acc: Account) => ReactNode` |
| Required identifiers are explicit | `id: string`, NOT optional |

---

## Hooks Inside Components

- Hooks must be called unconditionally at the top of the function. The `react-hooks/rules-of-hooks` ESLint rule enforces this.
- Use `useEffect` only for side effects. Don't put derived state in `useEffect` + `useState` — compute it during render.
- Use `useState` lazily for expensive init: `useState(() => computeOnce())`.
- Use `useMemo`/`useCallback` only when:
  - The result is passed to a memoized child whose render is non-trivial, OR
  - The dependency array of another hook would otherwise change every render.
  Otherwise it's premature optimization.
- For per-component IDs (label/input pairing), use `useId()` — never generate IDs manually.

---

## Selectors in Components

Subscribe to stores with **narrow selectors** that return primitives or stable references:

```tsx
// ✅ subscribes only to one slice
const accounts = useAccountsStore((s) => s.list);
const fetch = useAccountsStore((s) => s.fetch);

// ❌ subscribes to whole store; re-renders on every change
const store = useAccountsStore();
```

When multiple selectors are needed in one component, write multiple `useStore((s) => s.x)` calls — they are cheap.

For derived data, derive in the component or in a memoized helper, not in a selector that returns a new object every call (causes unnecessary re-renders).

---

## Styles: CSS Modules vs Global Classes

UI primitives use **global class names** (`btn`, `btn-primary`, `card-header`) defined in `src/styles/components.scss`. This keeps them small and overrideable.

Pages and features use **CSS Modules** (`<Component>.module.scss`) and import the styles object:

```tsx
// src/pages/AccountsPage.tsx
import styles from './AccountsPage.module.scss';

export function AccountsPage() {
  return <div className={styles.page}>...</div>;
}
```

The `vite.config.ts` `localsConvention: 'camelCase'` lets you write `.edit-layout` in SCSS and `styles.editLayout` in TSX.

### When to use which

- **Global**: anything reused across pages — buttons, cards, badges, form rows, tables.
- **Module**: anything page- or feature-specific — page layout, custom positioning, one-off animations.

---

## Accessibility (Minimum Bar)

Every interactive component must:

1. Render a semantic element where one exists (`<button>`, `<a>`, `<input>`, `<dialog>`). Don't put `onClick` on a `<div>` unless you also add `role`, `tabIndex`, and keyboard handlers — and you almost never need to.
2. Have an accessible name: a child text node, `aria-label`, or `aria-labelledby`. Icon-only buttons must have `aria-label`.
3. Manage focus on modal open/close: focus the first focusable element on open, restore focus to the trigger on close. Use the native `<dialog>` element when feasible (matches the existing `index.html` pattern).
4. Indicate loading/disabled state via `aria-busy` / `disabled`, not just visually.

When you can't avoid a non-semantic interactive element, suppress the lint rule explicitly with a comment naming the reason.

---

## Examples

### Card (passes title + extra slots, renders header conditionally)

```tsx
// src/components/ui/Card.tsx
import type { PropsWithChildren, ReactNode } from 'react';

interface CardProps {
  title?: ReactNode;
  extra?: ReactNode;
  className?: string;
}

export function Card({ title, extra, children, className }: PropsWithChildren<CardProps>) {
  return (
    <div className={className ? `card ${className}` : 'card'}>
      {(title || extra) && (
        <div className="card-header">
          <div className="title">{title}</div>
          {extra}
        </div>
      )}
      {children}
    </div>
  );
}
```

### Page (composes primitives, talks to store)

```tsx
// src/pages/ChannelsPage.tsx
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { useChannelsStore } from '@/stores';
import styles from './ChannelsPage.module.scss';

export function ChannelsPage() {
  const { t } = useTranslation();
  const channels = useChannelsStore((s) => s.list);
  const loading = useChannelsStore((s) => s.loading);
  const fetch = useChannelsStore((s) => s.fetch);

  useEffect(() => {
    fetch();
  }, [fetch]);

  return (
    <div className={styles.page}>
      <Card
        title={t('channels.title')}
        extra={
          <Button size="sm" onClick={fetch} loading={loading}>
            {t('common.refresh')}
          </Button>
        }
      >
        {/* table */}
      </Card>
    </div>
  );
}
```

---

## Wrong vs Correct

### Wrong: default export

```tsx
// ❌ rename refactors miss callers, and the imported name can drift
export default function Button(...) { ... }
```

### Correct

```tsx
// ✅ named export — import { Button } everywhere
export function Button(...) { ... }
```

### Wrong: boolean variant explosion

```tsx
// ❌ four mutually-exclusive flags
<Button primary danger ghost secondary>
```

### Correct

```tsx
// ✅ one literal-union prop
<Button variant="danger">
```

### Wrong: subscribing to the whole store

```tsx
// ❌ every store update re-renders this component
const store = useAccountsStore();
return <p>{store.list.length}</p>;
```

### Correct

```tsx
// ✅ narrow selector — re-renders only when the count changes
const count = useAccountsStore((s) => s.list.length);
return <p>{count}</p>;
```

### Wrong: clickable div

```tsx
// ❌ not keyboard-accessible, no role, no focus ring
<div onClick={save}>Save</div>
```

### Correct

```tsx
// ✅ semantic, focusable, keyboard-activatable for free
<Button onClick={save}>Save</Button>
```

---

## Common Mistakes

- **Spreading rest before the className**: order matters. `{...rest}` first, then `className={...}` last, so caller's `className` doesn't clobber ours. Or merge them explicitly.
- **Using `key={index}` for rows that can reorder**: use a stable id from the data (`key={account.id}`). Index keys cause focus/state bugs after delete or sort.
- **Returning `null` from a component vs returning `false`**: `null` is the canonical "render nothing". `false` works but is less explicit.
- **Forgetting to forward refs on form primitives**: if the primitive must be focusable by a parent (label association, form library), use `forwardRef`. Plain components are fine when refs are never forwarded.
