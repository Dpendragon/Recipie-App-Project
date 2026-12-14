import { BadRequestException, ValidationPipe } from '@nestjs/common';
import {
  DEFAULT_PAGE_LIMIT,
  MAX_PAGE_LIMIT,
  PaginationQueryDto,
  resolveLimit,
} from './pagination.dto';

// PaginationQueryDto dùng chung cho favorites, reviews/mine, recipes/mine.
// Dùng đúng cấu hình ValidationPipe toàn cục trong main.ts: mọi giá trị query
// đi vào dưới dạng chuỗi giống một request thật.
const pipe = new ValidationPipe({ whitelist: true, transform: true });

function parse(query: Record<string, unknown>): Promise<PaginationQueryDto> {
  return pipe.transform(query, {
    type: 'query',
    metatype: PaginationQueryDto,
  }) as Promise<PaginationQueryDto>;
}

// Trả danh sách thông báo lỗi của response 400.
async function errorMessages(query: Record<string, unknown>): Promise<string[]> {
  try {
    await parse(query);
  } catch (error) {
    if (error instanceof BadRequestException) {
      return (error.getResponse() as { message: string[] }).message;
    }
    throw error;
  }
  throw new Error('Mong đợi lỗi 400 nhưng query lại hợp lệ');
}

describe('Hằng số phân trang', () => {
  it('mặc định 20 dòng mỗi trang, tối đa 50', () => {
    expect(DEFAULT_PAGE_LIMIT).toBe(20);
    expect(MAX_PAGE_LIMIT).toBe(50);
  });
});

describe('PaginationQueryDto', () => {
  describe('dữ liệu hợp lệ', () => {
    it('query rỗng (trang đầu): không có cursor, limit mặc định 20', async () => {
      // Act
      const dto = await parse({});

      // Assert
      expect(dto).toBeInstanceOf(PaginationQueryDto);
      expect(dto.cursor).toBeUndefined();
      expect(dto.limit).toBe(DEFAULT_PAGE_LIMIT);
    });

    it('đổi cursor và limit từ chuỗi sang số', async () => {
      // Act
      const dto = await parse({ cursor: '15', limit: '10' });

      // Assert
      expect(dto.cursor).toBe(15);
      expect(dto.limit).toBe(10);
    });

    it.each([
      ['1', 1],
      ['50', 50],
    ])('limit ở biên "%s" vẫn hợp lệ', async (raw, expected) => {
      // Act
      const dto = await parse({ limit: raw });

      // Assert
      expect(dto.limit).toBe(expected);
    });

    it('cursor = 1 (nhỏ nhất) vẫn hợp lệ', async () => {
      // Act
      const dto = await parse({ cursor: '1' });

      // Assert
      expect(dto.cursor).toBe(1);
      expect(dto.limit).toBe(DEFAULT_PAGE_LIMIT);
    });

    it('trường lạ không khai báo trong DTO bị loại bỏ (whitelist)', async () => {
      // Act
      const dto = await parse({ limit: '5', offset: '100' });

      // Assert
      expect(dto).not.toHaveProperty('offset');
    });
  });

  describe('dữ liệu không hợp lệ (trả 400)', () => {
    it('lỗi validate được trả dưới dạng BadRequestException (HTTP 400)', async () => {
      // Act + Assert
      await expect(parse({ limit: '0' })).rejects.toBeInstanceOf(BadRequestException);
    });

    it.each([
      ['cursor = 0', { cursor: '0' }, 'cursor phải từ 1 trở lên'],
      ['cursor âm', { cursor: '-5' }, 'cursor phải từ 1 trở lên'],
      ['cursor = 1.5', { cursor: '1.5' }, 'cursor phải là số nguyên'],
      ['cursor không phải số', { cursor: 'abc' }, 'cursor phải là số nguyên'],
      ['limit = 0', { limit: '0' }, 'limit phải từ 1 trở lên'],
      ['limit = 51', { limit: '51' }, `limit tối đa là ${MAX_PAGE_LIMIT}`],
      ['limit = 2.5', { limit: '2.5' }, 'limit phải là số nguyên'],
      ['limit không phải số', { limit: 'abc' }, 'limit phải là số nguyên'],
    ])('%s → báo lỗi 400', async (_label, query, message) => {
      // Act
      const messages = await errorMessages(query);

      // Assert
      expect(messages).toContain(message);
    });

    it('cursor và limit cùng sai: báo đủ cả hai lỗi', async () => {
      // Act
      const messages = await errorMessages({ cursor: '0', limit: '100' });

      // Assert
      expect(messages).toEqual(
        expect.arrayContaining(['cursor phải từ 1 trở lên', 'limit tối đa là 50']),
      );
    });
  });
});

describe('resolveLimit', () => {
  // Service gọi trực tiếp (không qua DTO) nên hàm này phải tự kẹp giá trị.
  it('không truyền limit: dùng mặc định 20', () => {
    expect(resolveLimit()).toBe(DEFAULT_PAGE_LIMIT);
    expect(resolveLimit(undefined)).toBe(DEFAULT_PAGE_LIMIT);
  });

  it.each([
    [1, 1],
    [10, 10],
    [50, 50],
  ])('limit %d nằm trong khoảng 1..50 được giữ nguyên', (input, expected) => {
    expect(resolveLimit(input)).toBe(expected);
  });

  it.each([
    [0, 1],
    [-10, 1],
  ])('limit %d nhỏ hơn 1 được kẹp lên 1', (input, expected) => {
    expect(resolveLimit(input)).toBe(expected);
  });

  it.each([
    [51, 50],
    [1000, 50],
  ])('limit %d lớn hơn 50 được kẹp xuống 50', (input, expected) => {
    expect(resolveLimit(input)).toBe(expected);
  });
});
