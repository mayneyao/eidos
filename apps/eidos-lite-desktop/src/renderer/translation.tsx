import { createContext, useContext } from "react"

// A change in the configured language pair ends the current page session.
const TranslationContext = createContext("")
export const TranslationProvider = TranslationContext.Provider
export const useTranslation = () => useContext(TranslationContext)
