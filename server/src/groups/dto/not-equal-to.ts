import { registerDecorator, type ValidationArguments } from 'class-validator';

/** The value must differ from another property of the same object. */
export function NotEqualTo(property: string): PropertyDecorator {
  return (target, propertyName) =>
    registerDecorator({
      name: 'notEqualTo',
      target: target.constructor,
      propertyName: propertyName as string,
      validator: {
        validate: (value: unknown, args: ValidationArguments) => value !== (args.object as Record<string, unknown>)[property],
      },
    });
}
