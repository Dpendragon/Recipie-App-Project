import { BadRequestException } from '@nestjs/common';
import { MealSlot } from '../generated/prisma/enums';
import {
  DATE_ONLY_REGEX,
  MEAL_SLOT_VALUES,
  formatDateOnly,
  parseDateOnly,
  toApiMealSlot,
  toPrismaMealSlot,
} from './meal-plan.utils';

// Các hàm ở đây là hàm thuần (không gọi DB, không gọi API) nên không cần mock.

describe('meal-plan.utils', () => {
  describe('DATE_ONLY_REGEX', () => {
    it.each(['2026-12-14', '2024-02-29', '0001-01-01'])(
      'chấp nhận chuỗi đúng dạng YYYY-MM-DD: %s',
      (value) => {
        // Act + Assert
        expect(DATE_ONLY_REGEX.test(value)).toBe(true);
      },
    );

    it.each(['2026-1-5', '14/12/2026', '2026-12-14T00:00:00Z', '', ' 2026-12-14'])(
      'từ chối chuỗi sai dạng: "%s"',
      (value) => {
        expect(DATE_ONLY_REGEX.test(value)).toBe(false);
      },
    );
  });

  describe('parseDateOnly', () => {
    it('đổi "YYYY-MM-DD" thành Date lúc 00:00 UTC của đúng ngày đó', () => {
      // Arrange
      const input = '2026-12-14';

      // Act
      const result = parseDateOnly(input, 'Ngày');

      // Assert
      expect(result).toBeInstanceOf(Date);
      expect(result.toISOString()).toBe('2026-12-14T00:00:00.000Z');
    });

    it.each(['2024-02-29', '2000-02-29'])(
      'chấp nhận ngày 29/2 của năm nhuận: %s',
      (value) => {
        // Act
        const result = parseDateOnly(value, 'Ngày');

        // Assert
        expect(result.toISOString()).toBe(`${value}T00:00:00.000Z`);
      },
    );

    it.each([
      ['2026-02-30', 'ngày 30/2 không tồn tại'],
      ['2025-02-29', '29/2 của năm không nhuận'],
      ['2100-02-29', '2100 chia hết cho 100 nhưng không chia hết cho 400'],
      ['2026-04-31', 'tháng 4 chỉ có 30 ngày'],
      ['2026-13-01', 'tháng 13'],
      ['2026-00-10', 'tháng 0'],
      ['2026-01-00', 'ngày 0'],
    ])('ngày không có thật %s (%s) thì ném BadRequestException', (value) => {
      // Act + Assert
      expect(() => parseDateOnly(value, 'Ngày')).toThrow(BadRequestException);
    });

    it('thông báo lỗi có kèm tên trường được truyền vào', () => {
      // Act + Assert
      expect(() => parseDateOnly('2026-02-30', 'from')).toThrow(
        'from không hợp lệ (ngày không tồn tại)',
      );
    });
  });

  describe('formatDateOnly', () => {
    it('đổi Date (00:00 UTC) về chuỗi "YYYY-MM-DD"', () => {
      // Arrange
      const date = new Date(Date.UTC(2026, 11, 14));

      // Act
      const result = formatDateOnly(date);

      // Assert
      expect(result).toBe('2026-12-14');
    });

    it('lấy theo ngày UTC nên 23:59 UTC vẫn là cùng ngày', () => {
      // Arrange
      const date = new Date('2026-12-14T23:59:59.999Z');

      // Act + Assert
      expect(formatDateOnly(date)).toBe('2026-12-14');
    });

    it.each(['2026-01-01', '2024-02-29', '2026-12-31'])(
      'parse rồi format lại thì ra đúng chuỗi ban đầu: %s',
      (value) => {
        // Act
        const roundTrip = formatDateOnly(parseDateOnly(value, 'Ngày'));

        // Assert
        expect(roundTrip).toBe(value);
      },
    );
  });

  describe('toPrismaMealSlot / toApiMealSlot', () => {
    it.each([
      ['breakfast', MealSlot.BREAKFAST],
      ['lunch', MealSlot.LUNCH],
      ['dinner', MealSlot.DINNER],
    ] as const)('API "%s" <-> Prisma "%s"', (apiValue, prismaValue) => {
      // Act + Assert: đổi cả hai chiều
      expect(toPrismaMealSlot(apiValue)).toBe(prismaValue);
      expect(toApiMealSlot(prismaValue)).toBe(apiValue);
    });

    it('MEAL_SLOT_VALUES gồm đúng 3 buổi và mỗi giá trị đều có trong enum Prisma', () => {
      // Assert
      expect(MEAL_SLOT_VALUES).toEqual(['breakfast', 'lunch', 'dinner']);
      for (const value of MEAL_SLOT_VALUES) {
        expect(Object.values(MealSlot)).toContain(toPrismaMealSlot(value));
      }
    });
  });
});
