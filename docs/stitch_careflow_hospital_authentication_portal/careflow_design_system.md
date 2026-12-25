---
name: "CareFlow Healthcare System"
description: "Calm, trustworthy, clinical SaaS design system for CareFlow Hospital Appointment Management System."
---

## Overview

CareFlow is a hospital appointment management platform serving hospital administrators, physicians, receptionists, and patients. The visual language is calm, trustworthy, and clinical-grade: crisp white surfaces set against a cool alabaster canvas, anchored by deep Primary Navy (`#173B57`) and restrained Medical Teal (`#159A91`) accents.

The design system follows a **Corporate / Modern Minimalist** style tailored for high-stakes clinical environments. It prioritizes legibility, generous breathing room, subtle 1px structural borders, and restrained elevation—explicitly avoiding decorative gradients, glassmorphism, neon accents, or oversized rounded containers.

## Colors

The palette preserves CareFlow's clinical brand identity verbatim, pairing high-contrast navy and slate neutrals with medical teal for active focus and clinical accents, plus accessible semantic status tokens for form validation and system alerts.

- **Primary Navy (`#173B57`):** Anchors primary actions, brand authority, and key navigation chrome.
- **Medical Teal (`#159A91`):** Used with restraint for active focus rings, clinical indicators, and interactive highlights; paired with deeper teal (`#006A64`) for small text links to guarantee WCAG AA contrast.
- **Surfaces & Borders:** Pure white (`#FFFFFF`) elevated cards and form panels rest on a cool `#F7F9FB` background, separated by crisp `#E7ECF0` 1px borders.
- **Text Hierarchy:** Main text (`#263746`) provides sharp readability; secondary text (`#758391`) is reserved for supporting descriptions, placeholders, and metadata.

```yaml
colors:
  primary-navy: "#173B57"
  on-primary-navy: "#FFFFFF"
  primary-hover: "#0C334E"
  primary-tint: "#E8F2FF"
  medical-teal: "#159A91"
  medical-teal-dark: "#006A64"
  medical-teal-tint: "#F2FFFC"
  background: "#F7F9FB"
  white: "#FFFFFF"
  surface: "#FFFFFF"
  on-surface: "#263746"
  main-text: "#263746"
  secondary-text: "#64707D"
  border: "#E7ECF0"
  error: "#BA1A1A"
  on-error: "#FFFFFF"
  error-container: "#FFEDEA"
  on-error-container: "#690005"
  success: "#006A64"
  on-success: "#FFFFFF"
  success-container: "#F2FFFC"
  on-success-container: "#003733"
  warning: "#795826"
  on-warning: "#FFFFFF"
  warning-container: "#FFEEDB"
  on-warning-container: "#442B00"
```

## Typography

CareFlow pairs **Manrope** for display and section headings with **Inter** for UI controls, form labels, and body copy. Both typefaces feature open counters and clean geometric proportions optimized for long-session clinical readability across desktop, tablet, and mobile viewports.

```yaml
typography:
  display-lg:
    fontFamily: "Manrope"
    fontSize: 36px
    fontWeight: 700
    lineHeight: 44px
    letterSpacing: -0.5px
  display-lg-mobile:
    fontFamily: "Manrope"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 34px
    letterSpacing: -0.25px
  headline-lg:
    fontFamily: "Manrope"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 36px
    letterSpacing: -0.25px
  headline-md:
    fontFamily: "Manrope"
    fontSize: 22px
    fontWeight: 600
    lineHeight: 30px
    letterSpacing: -0.15px
  title-md:
    fontFamily: "Inter"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: 0px
  body-lg:
    fontFamily: "Inter"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 24px
    letterSpacing: 0px
  body-md:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Inter"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0px
  label-md:
    fontFamily: "Inter"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0px
  label-sm:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.1px
```

## Layout & Spacing

CareFlow uses a structured **8px base grid** (with a 4px micro-step for tight icon-to-label alignment). Desktop layouts (`1440px` reference) use a balanced split-screen or 12-column fluid workspace grid; tablet (`768px`) compacts proportions while preserving two-column or balanced single-column clarity; mobile (`390px`) stacks cleanly into a single column with zero horizontal overflow.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 16px
  gutter-lg: 24px
  gutter-xl: 32px
  section: 48px
  page-margin: 24px
```

## Elevation & Depth

Hierarchy is established primarily through crisp 1px `#E7ECF0` borders, tonal contrast between `#F7F9FB` backgrounds and `#FFFFFF` surfaces, and generous whitespace. Shadows are restrained to subtle, low-opacity ambient elevation on primary interactive surfaces or floating states. No glassmorphism (`backdrop-blur`), neon glows, or heavy drop shadows are permitted.

## Shapes

Corner radii are disciplined and functional, conveying clinical precision rather than playful consumer softness. Inputs and buttons use `8px` (`DEFAULT`); cards and alert banners use `12px` (`md`); checkboxes use `4px` (`sm`). Oversized pill cards or heavy `24px+` radii are avoided on primary containers.

```yaml
rounded:
  sm: 4px
  DEFAULT: 8px
  md: 12px
  lg: 16px
  full: 9999px
```

## Motion & Micro-interaction

Motion is crisp, immediate, and understated. Interactive focus rings, button hover fills, and password visibility toggles respond within `150ms` using `ease-out`. State banners (error, warning, success) enter smoothly without shifting layout geometry. Nothing loops or animates decoratively.

```yaml
motion:
  state-change:
    duration: 150ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 200ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
```

## Voice & Content Strategy

- **Tone of voice:** Calm, reassuring, clear, and direct. Avoid marketing buzzwords ("Reimagine", "Seamlessly", "Elevate") and never expose technical internals or overly specific authentication failure details.
- **Capitalisation:** Title case for primary brand headings and primary button labels ("Welcome Back", "Sign In"); sentence case for form descriptions, helper text, and error messages.
- **Security-conscious errors:** Authentication errors remain neutral and helpful without revealing account existence or sensitive status details (e.g., "Invalid email/username or password.").

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Alert** → `@components/alert.html` — `alert-info`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Checkbox** → `@components/checkbox.html` — `checkbox-standard`, `checkbox-group`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
- **Typography** → `@components/typography.html` — `typography-display`, `typography-body`, `typography-label`
