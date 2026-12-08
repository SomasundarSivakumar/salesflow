import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export const themeGroups = [
  { label: 'Classic', themes: [
    ['lavender', 'Lavender'], ['ocean', 'Ocean Blue'], ['forest', 'Forest Mist'], ['slate', 'Slate'],
  ] },
  { label: 'Marvel Edition', themes: [
    ['loki', 'Loki'], ['doom', 'Doctor Doom'], ['hulk', 'Hulk'],
    ['wanda', 'Wanda'], ['vision', 'Vision'], ['iron-man', 'Iron Man'],
    ['thor', 'Thor'], ['black-panther', 'Black Panther'], ['captain-america', 'Captain America'],
  ] },
  { label: 'Premium Colors', themes: [
    ['royal', 'Royal Gold'], ['sapphire', 'Sapphire'], ['rose-gold', 'Rose Gold'],
    ['emerald', 'Emerald'], ['amethyst', 'Amethyst'], ['copper', 'Copper'],
  ] },
]

export const useTheme = create(persist(set => ({
  theme: 'lavender',
  setTheme: theme => set({ theme }),
}), { name: 'salesflow-theme', partialize: ({ theme }) => ({ theme }) }))

function applyTheme({ theme }) {
  document.documentElement.dataset.theme = theme
}

applyTheme(useTheme.getState())
useTheme.subscribe(applyTheme)
