import assert from 'node:assert/strict'
import { test } from 'node:test'

import { lerNumeroDigitado } from '../shared/numeroDigitado'

test('número digitado: entende o formato brasileiro e recusa o americano em vez de adivinhar', () => {
  for (const [texto, lido] of [['', ''], ['1000', '1000'], ['1000,50', '1000.50'], ['1.000,50', '1000.50'], ['1.234.567,89', '1234567.89'], ['1000.50', '1000.50'], ['1.500', '1.500'], ['1.000.000', '1000000'], ['-5,5', '-5.5'], ['1,', '1.'], ['0,0001', '0.0001']])
    assert.equal(lerNumeroDigitado(texto), lido, texto)
  for (const texto of ['1,000.50', '1,000,000.50', '1,000,000', '1.000.50', '1,000.', '1,2,3']) assert.equal(lerNumeroDigitado(texto), null, texto)
})
