---
name: AI Screen Coach
description: A calm, compact operating companion for read-only screen guidance.
colors:
  action-blue: "#345ee8"
  action-blue-deep: "#2348c0"
  cool-paper: "#f4f6fb"
  white-paper: "#ffffff"
  ink-blue: "#192335"
  muted-slate: "#667187"
  hairline: "#dce2ec"
  healthy-mint: "#31a67a"
  attention-apricot: "#d77a37"
  danger-red: "#c64651"
typography:
  title:
    fontFamily: "Segoe UI Variable Text, Segoe UI, Microsoft YaHei UI, sans-serif"
    fontSize: "15px"
    fontWeight: 720
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Segoe UI Variable Text, Segoe UI, Microsoft YaHei UI, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.62
  label:
    fontFamily: "Segoe UI Variable Text, Segoe UI, Microsoft YaHei UI, sans-serif"
    fontSize: "11px"
    fontWeight: 700
    lineHeight: 1.3
rounded:
  compact: "9px"
  control: "10px"
  surface: "15px"
  message: "16px"
spacing:
  tight: "3px"
  small: "8px"
  medium: "12px"
  large: "16px"
components:
  button-primary:
    backgroundColor: "{colors.action-blue}"
    textColor: "{colors.white-paper}"
    rounded: "{rounded.control}"
    padding: "0 11px 0 14px"
    height: "34px"
  button-primary-hover:
    backgroundColor: "{colors.action-blue-deep}"
    textColor: "{colors.white-paper}"
    rounded: "{rounded.control}"
  button-secondary:
    backgroundColor: "#edf1f7"
    textColor: "#4d5c75"
    rounded: "{rounded.control}"
    padding: "0 10px"
    height: "34px"
  input:
    backgroundColor: "{colors.white-paper}"
    textColor: "{colors.ink-blue}"
    rounded: "{rounded.compact}"
    height: "32px"
---

# Design System: AI Screen Coach

## Overview

**Creative North Star: "The Live Margin Note"**

AI Screen Coach sits beside the user's real work like a precise note written in the margin: visible enough to guide, quiet enough not to become the task itself. The system is compact, information-first, and cool-toned, with small local signals for health, attention, and action.

The interface uses editorial hierarchy inside a native-feeling Windows utility window. Conversation is the dominant surface; mode, goal, and capture state stay legible without turning the product into a dashboard.

**Key Characteristics:**

- Cool paper fields with bright white working surfaces
- Ink-blue typography and a single decisive action blue
- Mint for healthy capture state and apricot for continuous attention
- Asymmetric message shapes and compact, familiar controls
- Motion limited to state changes, message arrival, and streaming feedback

## Colors

The palette is restrained and cool, using localized color to explain state rather than decorate the whole window.

### Primary

- **Action Blue:** The only strong interaction color, reserved for sending, active pinning, focus, and streaming feedback.
- **Deep Action Blue:** Hover state for the primary action.

### Secondary

- **Healthy Mint:** Screen capture readiness and enabled TTS state.
- **Attention Apricot:** Continuous-guidance mode and its small titlebar marker.

### Neutral

- **Cool Paper:** The application ground and conversation field.
- **White Paper:** Messages, fields, and composer surfaces.
- **Ink Blue:** Primary text.
- **Muted Slate:** Supporting labels and status text.
- **Hairline:** Dividers and quiet component borders.

**The Local Color Rule.** Saturated color belongs to an action or a live state; large background regions remain cool paper or white.

## Typography

**Display Font:** Segoe UI Variable Text, with Segoe UI and Microsoft YaHei UI fallbacks  
**Body Font:** Segoe UI Variable Text, with Segoe UI and Microsoft YaHei UI fallbacks

**Character:** Native, compact, and direct. Hierarchy comes from weight and spacing rather than oversized display type.

### Hierarchy

- **Title** (720, 15px, 1.2): Product identity in the titlebar.
- **Body** (400, 13px, 1.62): Conversation and instructional copy.
- **Label** (700, 11px, 1.3): Mode, goal, status, and action context.
- **Metadata** (600, 10px): Time, model, and capture source.

**The Compact Authority Rule.** Controls and labels remain small, but important actions use weight and contrast strong enough to scan immediately.

## Layout

The desktop window uses four fixed zones: titlebar, control deck, flexible conversation, and anchored composer. The conversation owns all remaining height and scrolls independently.

Horizontal spacing follows an 8–16px rhythm. The compact window can shrink to 380×560 logical pixels without changing topology: controls retain their order, messages narrow naturally, and the composer stays anchored.

## Elevation & Depth

Depth is ambient and restrained. White working surfaces lift from cool paper through a thin border and a soft downward shadow; controls inside those surfaces stay mostly flat.

### Shadow Vocabulary

- **Conversation Lift** (`0 7px 18px rgba(52, 65, 92, 0.07)`): Assistant messages.
- **Composer Lift** (`0 7px 20px rgba(49, 64, 94, 0.08)`): The input surface.
- **Floating Utility** (`0 12px 32px rgba(42, 59, 92, 0.10)`): Temporary error notice.

**The One-Layer Rule.** A raised surface may contain flat controls, not another independently shadowed card hierarchy.

## Shapes

Corners are soft but purposeful. Utility controls use 9–10px radii, while message and composer surfaces use 15–16px radii. Message bubbles keep one tighter corner to encode speaker direction. The Luna mark uses a 12px rounded square with one tighter lower corner.

## Components

### Buttons

- **Shape:** Compact rounded controls (10px).
- **Primary:** Action blue, white text, 34px height, soft downward depth.
- **Secondary:** Cool gray fill with slate text and no independent shadow.
- **Hover / Focus:** Darker local fill on hover and a visible blue focus ring.

### Chips

- **Style:** The mode switch is a two-option segmented control on a cool gray rail.
- **State:** Active options become white; continuous mode uses a pale apricot state.

### Cards / Containers

- **Corner Style:** 15–16px on conversation and composer surfaces.
- **Background:** White paper over cool paper.
- **Shadow Strategy:** One ambient shadow per major working surface.
- **Border:** One-pixel cool hairline.
- **Internal Padding:** 11–16px depending on density.

### Inputs / Fields

- **Style:** White field, one-pixel hairline, 9px radius.
- **Focus:** Blue border and soft focus ring.
- **Composer:** Borderless textarea inside a raised white container with a blue caret.

### Navigation

The custom titlebar uses one SVG stroke family for pin, minimize, close, analyze, and send. Window controls remain icon-only with visible focus and descriptive accessibility labels.

### Conversation Message

Assistant messages are white paper with a source label and timestamp. User messages use a pale blue fill and align right. Streaming adds a short blue caret to the active assistant response.

## Do's and Don'ts

### Do:

- **Do** keep the current mode and screen-capture health visible at all times.
- **Do** reserve action blue for direct user actions and focus.
- **Do** keep each assistant response visually tied to its source: conversation, voice, screen analysis, or continuous guidance.
- **Do** use the same thin-stroke SVG language for every icon.

### Don't:

- **Don't** add charts, quotas, dashboards, or generic metric cards.
- **Don't** turn every status or setting into a separate Bento card.
- **Don't** use page-wide gradients, glass effects, emoji icons, or decorative motion.
- **Don't** add controls that imply mouse, keyboard, clipboard, or foreground-window automation.
