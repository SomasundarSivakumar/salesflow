import { create } from 'zustand'

export const useUI = create(set => ({
  collapsed: false,
  menuOpen: false,
  dark: false,
  toggleSidebar: () => set(state => ({ collapsed: !state.collapsed })),
  toggleMenu: () => set(state => ({ menuOpen: !state.menuOpen })),
  closeMenu: () => set({ menuOpen: false }),
  toggleTheme: () => set(state => ({ dark: !state.dark })),
}))

