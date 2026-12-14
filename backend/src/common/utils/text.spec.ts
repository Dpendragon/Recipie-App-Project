import { foldVietnamese } from './text';

// foldVietnamese đưa chữ tiếng Việt về dạng "không dấu, chữ thường" để so khớp
// tên món khi tìm kiếm (local-db.provider), ví dụ "Phở Bò" khớp với "pho bo".
describe('foldVietnamese', () => {
  it.each([
    ['Phở Bò', 'pho bo'],
    ['Bánh mì', 'banh mi'],
    ['Cơm tấm sườn', 'com tam suon'],
    ['Gỏi cuốn', 'goi cuon'],
    ['Bún chả Hà Nội', 'bun cha ha noi'],
  ])('"%s" → "%s"', (input, expected) => {
    expect(foldVietnamese(input)).toBe(expected);
  });

  it('bỏ đủ 5 loại dấu thanh (sắc, huyền, hỏi, ngã, nặng)', () => {
    expect(foldVietnamese('á à ả ã ạ')).toBe('a a a a a');
  });

  it('bỏ dấu mũ, dấu móc, dấu trăng (â ê ô ơ ư ă)', () => {
    expect(foldVietnamese('â ê ô ơ ư ă')).toBe('a e o o u a');
  });

  it('chữ có cả dấu mũ và dấu thanh (ấ, ệ, ở, ữ, ặ) về chữ gốc', () => {
    expect(foldVietnamese('ấ ệ ở ữ ặ')).toBe('a e o u a');
  });

  it('đổi "đ" và "Đ" thành "d" (NFD không tách được chữ đ)', () => {
    expect(foldVietnamese('đậu')).toBe('dau');
    expect(foldVietnamese('Đậu phụ')).toBe('dau phu');
  });

  it('đổi chữ hoa thành chữ thường', () => {
    expect(foldVietnamese('CANH CHUA')).toBe('canh chua');
  });

  it('cắt khoảng trắng hai đầu', () => {
    expect(foldVietnamese('   chả giò  ')).toBe('cha gio');
  });

  it('giữ nguyên khoảng trắng ở giữa (không gộp nhiều dấu cách)', () => {
    expect(foldVietnamese('bò  kho')).toBe('bo  kho');
  });

  it('chữ dựng sẵn (NFC) và chữ tổ hợp (NFD) cho cùng một kết quả', () => {
    // Arrange: bàn phím khác nhau có thể gửi "ở" theo 2 cách mã hoá khác nhau
    const composed = 'Phở'.normalize('NFC');
    const decomposed = 'Phở'.normalize('NFD');

    // Act + Assert
    expect(decomposed).not.toBe(composed);
    expect(foldVietnamese(composed)).toBe('pho');
    expect(foldVietnamese(decomposed)).toBe('pho');
  });

  it('chuỗi tiếng Anh, số và ký hiệu không bị thay đổi (ngoài chữ thường)', () => {
    expect(foldVietnamese('Chicken Soup 2-in-1!')).toBe('chicken soup 2-in-1!');
  });

  it.each([
    ['', ''],
    ['   ', ''],
  ])('chuỗi rỗng/toàn khoảng trắng "%s" → chuỗi rỗng', (input, expected) => {
    expect(foldVietnamese(input)).toBe(expected);
  });

  it('gọi lại lần nữa trên kết quả không đổi gì (idempotent)', () => {
    // Arrange
    const once = foldVietnamese('  Bánh Xèo Miền Tây ');

    // Act + Assert
    expect(foldVietnamese(once)).toBe(once);
    expect(once).toBe('banh xeo mien tay');
  });
});
