# @panko/ui — instructions for coding agents

This is Panko's design system. When you build UI in `apps/web`, **use it instead
of writing your own components or styles**. `components.json` (next to this
file) lists every component with its import, description and props — **look
props up there, don't guess them**.

## 1. Setup

- The package is a workspace of `web/` (`"@panko/ui": "workspace:*"`).
- Tailwind 4. The app's main CSS imports `@import "@panko/ui/tailwind.css";`
  (Tailwind, fonts, tokens, accents, dark mode and component classes).
- The root is wrapped once in `ModeProvider` > `TooltipProvider` (with `<Toaster />`).
- The look is set on `<html>`, never in components:
  - `data-theme="panko"` — Panko's root (the accent sets hang off it);
  - `data-accent="…"` — the user's accent (`PANKO_ACCENTS`); none = the base amber;
  - `data-mode="dark"` — set by `ModeProvider`, not by hand.

## 2. Which component for what

| Need | Use |
| --- | --- |
| Action | `Button` (`variant`: primary for THE main action, outline for secondary, ghost for low emphasis; `destructive` for THE destructive action of a dialog, `destructive-outline` for a secondary one; `size` `md` by default, `sm` in toolbars, `icon*` + `aria-label` for icon buttons) |
| Text input | `Input` / `Textarea` inside `Field` (label, hint, error) |
| Pick one of few | `SegmentedChoice` (a value in a form); `Tabs` to switch what the page shows |
| Pick one of many | `Select` (never a native `<select>`); searchable: `Popover` + `Command` |
| Yes/no | `Switch`; agreeing to something: `Checkbox`; with explanations: `RadioGroup` |
| Date / file | `DatePicker`, `Calendar`; `FileInput` (never a bare `<input type="file">`) |
| App shell | `SidebarProvider` + `Sidebar` + `SidebarInset`, `SidebarUser` in `SidebarFooter`; `PageBar` with `SidebarTrigger`, `PageBarTitle` and `PageBarSearch` (the global search, ⌘K) |
| A page | `Page`, `PageHeader`, `Section`, `Grid`, `Stack`, `Split` + `SplitAside` (ingredients beside steps: `width="two-fifths" sticky`), `Card` |
| Menus | `DropdownMenu`; the same actions on right click / long press: a `MenuAction` list rendered with `DropdownMenuActions` and `ActionContextMenu` |
| Dialogs | `Dialog` (`size`, `DialogBody` scrolls), `AlertDialog` (destructive confirmation), `Sheet`, `Drawer` |
| Settings | `SettingsGroup` of `SettingRow`s; `AccentPicker` for the accent; `Mode` for light · system · dark |
| A count with − and + | `NumberStepper` (servings) |
| Feedback | `toast()`, `Alert`, `Progress`, `Spinner`, `Skeleton`, `Empty` |
| Lists and facts | `Item`/`ItemGroup`, `Badge` (neutral `secondary` by default), `Facts`/`Fact`, `Timeline`, `CopyField`, `Kbd` |

**Use the defaults.** Take components as they come — size, variant, spacing
and look. A different look is a prop, not a className. If nothing fits,
compose existing components; if that still isn't enough, propose adding it to
`packages/ui` (with an entry in `components.json`).

## 3. Rules

- **No hand-made styling of the look.** No hex colours, no custom shadows, no
  new radii: use the tokens as utilities (`bg-paper`, `bg-surface`, `text-navy`,
  `text-body`, `text-muted`, `text-accent-ink`, `border-line`, `bg-accent-soft`,
  `shadow-card`…) and the component classes. That is what makes accents and
  dark mode work.
- **Meaning colours don't follow the accent.** Good is `success`, bad is
  `destructive`, at risk is `warning`; text on their fills takes
  `text-on-success` / `text-on-destructive` / `text-on-warning`.
- **Buttons and chips**: solid accent with white content, or neutral — never a
  pale tint with text of the same hue.
- **Corners** take the system's shape (`corner-shape: var(--corner)`, already on
  `rounded-*` and component classes); nested corners are concentric.
- **Spacing comes from the layout components** (`Page`, `Section`, `Stack`,
  `Grid`, `Card size`) or the role utilities (`p-page`, `gap-section`,
  `gap-group`, `gap-item`, `p-card`) — not `p-4`, `gap-6`, `mt-8`.
- **Long texts**: `text-clamp-2` / `text-clamp-3` or `truncate`.
- **Icons**: Tabler (`@tabler/icons-react`), `size-4` in controls.
- **Accessibility**: icon-only buttons have an `aria-label` (and a `Tooltip`),
  fields a label, dialogs a title; built-in screen-reader labels in the app's
  language.

## 4. Before you say it's done

Run `ds-check` on the app (`node packages/ui/scripts/ds-check.mjs apps/web/src`):
it must report nothing. It flags made-up values, hex colours, spacing by
number, restyled design-system components, native pickers and icon buttons
without a label. To accept one case on purpose, put `ds-check-ignore` with the
reason in a comment on that line or the line above.

Then look at the screens you touched in light and dark, at desktop and mobile
width.
