import { RankedRecipe } from './providers/recipe-provider.interface';
import { byRelevance } from './recipe-relevance';

// Tạo một món "trung tính": mọi tiêu chí đều hoà, test chỉ đổi đúng tiêu chí cần kiểm tra.
function recipe(overrides: Partial<RankedRecipe> = {}): RankedRecipe {
  return {
    id: '1',
    source: 'LOCAL',
    title: 'Món',
    imageUrl: null,
    readyInMinutes: null,
    servings: null,
    matchedCount: null,
    totalIngredients: null,
    averageRating: null,
    reviewCount: 0,
    ...overrides,
  };
}

// Sắp xếp rồi chỉ lấy id để so sánh cho dễ đọc.
function sortIds(list: RankedRecipe[]): string[] {
  return [...list].sort(byRelevance).map((r) => r.id);
}

describe('byRelevance', () => {
  describe('1) số nguyên liệu khớp', () => {
    it('khớp nhiều nguyên liệu hơn thì đứng trước, dù thiếu nhiều hơn', () => {
      // Arrange
      const a = recipe({ id: 'a', matchedCount: 2, totalIngredients: 10 }); // thiếu 8
      const b = recipe({ id: 'b', matchedCount: 3, totalIngredients: 20 }); // thiếu 17

      // Act
      const result = sortIds([a, b]);

      // Assert
      expect(result).toEqual(['b', 'a']);
    });

    it('matchedCount null được coi như 0', () => {
      // Arrange
      const noMatch = recipe({ id: 'a', matchedCount: null });
      const oneMatch = recipe({ id: 'b', matchedCount: 1, totalIngredients: 1 });

      // Act + Assert
      expect(sortIds([noMatch, oneMatch])).toEqual(['b', 'a']);
    });
  });

  describe('2) số nguyên liệu còn thiếu', () => {
    it('cùng số khớp thì món thiếu ít hơn đứng trước', () => {
      // Arrange
      const a = recipe({ id: 'a', matchedCount: 2, totalIngredients: 6 }); // thiếu 4
      const b = recipe({ id: 'b', matchedCount: 2, totalIngredients: 3 }); // thiếu 1

      // Act + Assert
      expect(sortIds([a, b])).toEqual(['b', 'a']);
    });

    it('tiêu chí thiếu nguyên liệu được xét trước tiêu chí tên', () => {
      // Arrange: a trùng tên hẳn nhưng thiếu nhiều hơn
      const a = recipe({ id: 'a', matchedCount: 1, totalIngredients: 5, nameTier: 0 });
      const b = recipe({ id: 'b', matchedCount: 1, totalIngredients: 2, nameTier: 2 });

      // Act + Assert
      expect(sortIds([a, b])).toEqual(['b', 'a']);
    });
  });

  describe('3) mức khớp tên', () => {
    it('trùng hẳn (0) > bắt đầu bằng (1) > có chứa (2) > không tìm theo tên', () => {
      // Arrange
      const list = [
        recipe({ id: 'none' }),
        recipe({ id: 'contains', nameTier: 2 }),
        recipe({ id: 'exact', nameTier: 0 }),
        recipe({ id: 'prefix', nameTier: 1 }),
      ];

      // Act + Assert
      expect(sortIds(list)).toEqual(['exact', 'prefix', 'contains', 'none']);
    });

    it('tiêu chí tên được xét trước nguồn và điểm đánh giá', () => {
      // Arrange: b là Spoonacular, điểm thấp hơn, nhưng khớp tên tốt hơn
      const a = recipe({ id: 'a', source: 'LOCAL', nameTier: 2, averageRating: 5 });
      const b = recipe({ id: 'b', source: 'SPOONACULAR', nameTier: 0, averageRating: 1 });

      // Act + Assert
      expect(sortIds([a, b])).toEqual(['b', 'a']);
    });
  });

  describe('4) nguồn', () => {
    it('hoà mọi tiêu chí trên thì món LOCAL đứng trước SPOONACULAR, dù điểm thấp hơn', () => {
      // Arrange
      const spoon = recipe({ id: 'a', source: 'SPOONACULAR', averageRating: 5 });
      const local = recipe({ id: 'b', source: 'LOCAL', averageRating: 1 });

      // Act + Assert
      expect(sortIds([spoon, local])).toEqual(['b', 'a']);
    });

    it('trả -1 / 1 đúng chiều', () => {
      // Arrange
      const local = recipe({ source: 'LOCAL' });
      const spoon = recipe({ source: 'SPOONACULAR' });

      // Act + Assert
      expect(byRelevance(local, spoon)).toBe(-1);
      expect(byRelevance(spoon, local)).toBe(1);
    });
  });

  describe('5) điểm đánh giá', () => {
    it('cùng nguồn thì điểm cao hơn đứng trước; chưa có điểm (null) coi như 0', () => {
      // Arrange
      const list = [
        recipe({ id: 'a', averageRating: null }),
        recipe({ id: 'b', averageRating: 4.5 }),
        recipe({ id: 'c', averageRating: 3 }),
      ];

      // Act + Assert
      expect(sortIds(list)).toEqual(['b', 'c', 'a']);
    });
  });

  describe('6) id', () => {
    it('hoà hoàn toàn thì sắp theo id tăng dần (so sánh chuỗi)', () => {
      // Arrange
      const list = [recipe({ id: 'c' }), recipe({ id: 'a' }), recipe({ id: 'b' })];

      // Act + Assert
      expect(sortIds(list)).toEqual(['a', 'b', 'c']);
    });

    it('id so sánh như chuỗi nên "10" đứng trước "9"', () => {
      // Arrange
      const list = [recipe({ id: '9' }), recipe({ id: '10' })];

      // Act + Assert
      expect(sortIds(list)).toEqual(['10', '9']);
    });

    it('cùng một món thì trả 0', () => {
      // Arrange
      const r = recipe({ id: '7', matchedCount: 1, totalIngredients: 2, averageRating: 4 });

      // Act + Assert
      expect(byRelevance(r, { ...r })).toBe(0);
    });
  });

  it('thứ tự kết quả không phụ thuộc thứ tự đầu vào', () => {
    // Arrange
    const list = [
      recipe({ id: '3', source: 'SPOONACULAR', matchedCount: 2, totalIngredients: 4 }),
      recipe({ id: '1', matchedCount: 2, totalIngredients: 4, averageRating: 4 }),
      recipe({ id: '2', matchedCount: 3, totalIngredients: 9 }),
      recipe({ id: '4', matchedCount: 2, totalIngredients: 4, averageRating: 4 }),
    ];
    const expected = ['2', '1', '4', '3'];

    // Act + Assert
    expect(sortIds(list)).toEqual(expected);
    expect(sortIds([...list].reverse())).toEqual(expected);
  });

  it('danh sách rỗng thì vẫn rỗng', () => {
    expect(sortIds([])).toEqual([]);
  });
});
