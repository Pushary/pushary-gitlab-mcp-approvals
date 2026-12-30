const WINDOWS_LINE_BREAK = /\r\n/g
const HIDDEN_CHARACTERS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u2800\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu
const CODE_POINT_DIGITS = 4
const ELLIPSIS = '…'

const visibleCodeOf = (character: string): string =>
  `\\u{${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(CODE_POINT_DIGITS, '0')}}`

export const withHiddenCharactersShown = (text: string): string =>
  text.replace(WINDOWS_LINE_BREAK, '\n').replace(HIDDEN_CHARACTERS, visibleCodeOf)

export const truncated = (text: string, max: number): string => {
  const characters = Array.from(text)
  return characters.length <= max ? text : `${characters.slice(0, max - 1).join('')}${ELLIPSIS}`
}

export const oneLine = (text: string, max: number): string => truncated(withHiddenCharactersShown(text).replace(/\s+/g, ' ').trim(), max)
