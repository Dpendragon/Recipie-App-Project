import { BadRequestException, HttpStatus, RequestMethod } from '@nestjs/common';
import {
  EXCEPTION_FILTERS_METADATA,
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { Test } from '@nestjs/testing';
import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator';
import {
  ImageTooLargeFilter,
  imageUploadOptions,
  MediaController,
  MISSING_FILE_MESSAGE,
} from './media.controller';
import { MediaService } from './media.service';

// Controller chỉ kiểm tra "có file hay không" rồi chuyển cho MediaService nên service
// được mock toàn bộ (không gọi Cloudinary thật).
// fileFilter (định dạng ảnh), giới hạn 5 MB và ImageTooLargeFilter đã được test trong
// media.service.spec.ts, ở đây không lặp lại.
const mediaServiceMock = {
  uploadImage: jest.fn(),
};

function makeFile(overrides: Partial<Express.Multer.File> = {}): Express.Multer.File {
  return {
    fieldname: 'file',
    originalname: 'mon-an.jpg',
    mimetype: 'image/jpeg',
    size: 1024,
    buffer: Buffer.from('anh-gia-lap'),
    ...overrides,
  } as Express.Multer.File;
}

describe('MediaController', () => {
  let controller: MediaController;

  beforeEach(async () => {
    jest.resetAllMocks();
    const moduleRef = await Test.createTestingModule({
      controllers: [MediaController],
      providers: [{ provide: MediaService, useValue: mediaServiceMock }],
    }).compile();
    controller = moduleRef.get(MediaController);
  });

  describe('POST /media/images', () => {
    it('có file: chuyển đúng file cho service và trả nguyên { url }', async () => {
      // Arrange
      const file = makeFile();
      const uploaded = { url: 'https://res.cloudinary.com/demo/image/upload/mon-an.jpg' };
      mediaServiceMock.uploadImage.mockResolvedValue(uploaded);

      // Act
      const result = await controller.upload(file);

      // Assert
      expect(mediaServiceMock.uploadImage).toHaveBeenCalledTimes(1);
      expect(mediaServiceMock.uploadImage).toHaveBeenCalledWith(file);
      expect(result).toBe(uploaded);
    });

    it('thiếu file: báo 400 kèm thông báo tiếng Việt, không gọi service', () => {
      // Act + Assert: lỗi ném ngay (đồng bộ), trước khi gọi service
      let caught: unknown;
      try {
        void controller.upload(undefined);
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(BadRequestException);
      expect((caught as BadRequestException).getStatus()).toBe(HttpStatus.BAD_REQUEST);
      expect((caught as BadRequestException).message).toBe(MISSING_FILE_MESSAGE);
      expect(mediaServiceMock.uploadImage).not.toHaveBeenCalled();
    });

    it('gọi không truyền tham số (không có field "file") cũng báo thiếu ảnh', () => {
      // Act + Assert
      expect(() => controller.upload()).toThrow(MISSING_FILE_MESSAGE);
      expect(mediaServiceMock.uploadImage).not.toHaveBeenCalled();
    });

    it('lỗi từ service (vd Cloudinary lỗi) được ném tiếp ra ngoài, không bị nuốt', async () => {
      // Arrange
      mediaServiceMock.uploadImage.mockRejectedValue(new Error('Cloudinary lỗi'));

      // Act + Assert
      await expect(controller.upload(makeFile())).rejects.toThrow('Cloudinary lỗi');
    });
  });

  describe('Khai báo route (metadata)', () => {
    const proto = MediaController.prototype as unknown as Record<string, object>;

    it('controller gắn với tiền tố /media', () => {
      // Act
      const prefix = Reflect.getMetadata(PATH_METADATA, MediaController);

      // Assert
      expect(prefix).toBe('media');
    });

    it('upload gắn với POST /media/images', () => {
      // Act
      const method = Reflect.getMetadata(METHOD_METADATA, proto.upload);
      const path = Reflect.getMetadata(PATH_METADATA, proto.upload);

      // Assert
      expect(method).toBe(RequestMethod.POST);
      expect(path).toBe('images');
    });

    it('route không gắn @Public: phải đăng nhập (JWT) mới tải ảnh được', () => {
      // Act
      const onHandler = Reflect.getMetadata(IS_PUBLIC_KEY, proto.upload);
      const onClass = Reflect.getMetadata(IS_PUBLIC_KEY, MediaController);

      // Assert
      expect(onHandler).toBeUndefined();
      expect(onClass).toBeUndefined();
    });

    it('dùng ImageTooLargeFilter để đổi lỗi 413 (file quá lớn) thành 400', () => {
      // Act
      const filters = Reflect.getMetadata(EXCEPTION_FILTERS_METADATA, proto.upload) as unknown[];

      // Assert
      expect(filters).toEqual([ImageTooLargeFilter]);
    });

    it('gắn đúng 1 interceptor nhận file (FileInterceptor)', () => {
      // Act
      const interceptors = Reflect.getMetadata(INTERCEPTORS_METADATA, proto.upload) as unknown[];

      // Assert
      expect(interceptors).toHaveLength(1);
      expect(typeof interceptors[0]).toBe('function'); // FileInterceptor trả về một class
    });

    it('tham số đầu tiên lấy file đã upload (@UploadedFile())', () => {
      // Arrange: Nest lưu tham số route theo dạng { "<loại>:<index>": { index, data, pipes } }
      const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, MediaController, 'upload') as Record<
        string,
        { index: number }
      >;

      // Act
      const fileArg = args[`${RouteParamtypes.FILE}:0`];

      // Assert
      expect(fileArg).toBeDefined();
      expect(fileArg.index).toBe(0);
    });
  });

  describe('imageUploadOptions.storage', () => {
    it('lưu ảnh trong bộ nhớ (memoryStorage), không ghi ra đĩa', () => {
      // Arrange: diskStorage của multer có getDestination/getFilename, memoryStorage thì không
      const storage = imageUploadOptions.storage as Record<string, unknown>;

      // Assert
      expect(storage).toBeDefined();
      expect(typeof storage._handleFile).toBe('function');
      expect(storage).not.toHaveProperty('getDestination');
      expect(storage).not.toHaveProperty('getFilename');
    });
  });
});
