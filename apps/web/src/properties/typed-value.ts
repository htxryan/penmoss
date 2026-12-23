import { type PropertyType, type PropertyValue, propertyFromInput } from '@penmoss/core/properties';

/**
 * What a property's field holds, read as `type`; undefined when it can't be one. A number or date
 * field that is half typed (“5e”, a day with no year) says it is empty, and an empty field empties
 * the property, so what the field itself calls bad is refused first, and cleared from it.
 */
export function valueTyped(
  type: Exclude<PropertyType, 'other'>,
  text: string,
  field: HTMLInputElement | null,
): PropertyValue | undefined {
  if (field?.validity.badInput) {
    field.value = '';
    return undefined;
  }
  return propertyFromInput(type, text);
}
