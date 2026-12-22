export default defineAppConfig({
  ui: {
    colors: {
      neutral: 'neutral',
    },
    // Loading (a button's `loading`, Nuxt UI's busy states) is the pack's ring of dots, graded
    // from a bright head (public/micrographics/icons/ring.svg), turned by Nuxt UI's `animate-spin`.
    icons: {
      loading: 'i-mg-ring',
    },
    // `primary` is the user's accent and marks status only; plain buttons stay black and white.
    button: {
      defaultVariants: {
        color: 'neutral',
      },
    },
    // A shared hook on the popup itself, including portalled submenus, not its trigger.
    dropdownMenu: { slots: { content: 'nav-surface' } },
    contextMenu: { slots: { content: 'nav-surface' } },
    popover: { slots: { content: 'nav-surface' } },
    // `layer`: the lighter surface of what floats at night, without the menus' selection marks.
    tooltip: { slots: { content: 'layer' } },
    toast: { slots: { root: 'layer' } },
    // Overlays dim the window with the ground colour and a light blur (the mockup's scrim). The
    // stock `bg-elevated/75` is nearly clear now that elevated is a translucent hover fill.
    modal: {
      slots: { content: 'layer' },
      variants: {
        overlay: {
          true: {
            overlay: 'bg-[color-mix(in_srgb,var(--ground)_55%,transparent)] backdrop-blur-[6px]',
          },
        },
      },
    },
    slideover: {
      slots: {
        content: 'layer',
        overlay: 'fixed inset-0 bg-[color-mix(in_srgb,var(--ground)_55%,transparent)] backdrop-blur-[6px]',
      },
    },
    drawer: {
      slots: {
        content: 'layer',
        overlay: 'fixed inset-0 bg-[color-mix(in_srgb,var(--ground)_55%,transparent)] backdrop-blur-[6px]',
      },
    },
    // Code is set on a fill, not in a box (UI-POLISH B2).
    prose: {
      code: {
        variants: {
          color: {
            neutral: 'border-0 bg-elevated',
          },
        },
      },
      pre: {
        slots: {
          base: 'border-0 bg-elevated',
          header: 'border-0 bg-elevated',
        },
      },
    },
    // Its thumb is stock `shadow-lg`, which is what floats over the window here (main.css).
    switch: { slots: { thumb: 'shadow-sm' } },
    input: {
      defaultVariants: {
        variant: 'subtle',
      },
    },
    select: {
      slots: { content: 'nav-surface' },
      defaultVariants: {
        variant: 'subtle',
      },
    },
    textarea: {
      defaultVariants: {
        variant: 'subtle',
      },
    },
    selectMenu: {
      slots: { content: 'nav-surface' },
      defaultVariants: {
        variant: 'subtle',
      },
    },
    inputMenu: {
      slots: { content: 'nav-surface' },
      defaultVariants: {
        variant: 'subtle',
      },
    },
    inputNumber: {
      defaultVariants: {
        variant: 'subtle',
      },
    },
    inputTags: {
      defaultVariants: {
        variant: 'subtle',
      },
    },
    inputDate: {
      defaultVariants: {
        variant: 'subtle',
      },
    },
    inputTime: {
      defaultVariants: {
        variant: 'subtle',
      },
    },
    pinInput: {
      defaultVariants: {
        variant: 'subtle',
      },
    },
  },
})
