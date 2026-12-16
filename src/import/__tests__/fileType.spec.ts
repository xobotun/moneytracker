import { describe, expect, it } from 'vitest'
import { fileTypeOf } from '../fileType'

describe('the type a downloaded file is given', () => {
  it('STMT-05.14 gives a savings statement CSV back as a CSV and its PDF as a PDF', () => {
    expect(fileTypeOf('revolut-savings-pdf', 'savings-statement.csv')).toBe('text/csv')
    expect(fileTypeOf('revolut-savings-pdf', 'Savings-Statement.CSV')).toBe('text/csv')
    expect(fileTypeOf('revolut-savings-pdf', 'savings-statement.pdf')).toBe('application/pdf')
    expect(fileTypeOf('revolut-savings-pdf', 'shared file')).toBe('application/pdf')
  })

  it('types the account statements by their format, and any other file by its extension', () => {
    expect(fileTypeOf('revolut-csv', 'export')).toBe('text/csv')
    expect(fileTypeOf('revolut-pdf', 'export')).toBe('application/pdf')
    expect(fileTypeOf('unknown', 'notes.csv')).toBe('text/csv')
    expect(fileTypeOf(null, 'scan.PDF')).toBe('application/pdf')
    expect(fileTypeOf('unknown', 'photo.heic')).toBe('application/octet-stream')
  })
})
