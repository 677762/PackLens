// Optional independent generator, run with Java 17+ and Zip4j 2.11.5 in a fresh scratch directory.
import java.nio.file.*;
import java.util.*;
import net.lingala.zip4j.ZipFile;
import net.lingala.zip4j.model.ZipParameters;
import net.lingala.zip4j.model.enums.CompressionMethod;

class SpanFixture {
    public static void main(String[] args) throws Exception {
        var files = new ArrayList<java.io.File>();
        if(args.length==1)files.add(Path.of(args[0]).toFile());
        else for (int i=1;i<=3;i++) {
            byte[] b = new byte[50000];
            for (int j=0;j<b.length;j++) b[j]=(byte)(j*7+i);
            files.add(Files.write(Path.of("level-"+i+".bin"),b,StandardOpenOption.CREATE_NEW).toFile());
        }
        var config = new ZipParameters();
        config.setCompressionMethod(CompressionMethod.STORE);
        try(var z=new ZipFile("game.zip")){
            z.createSplitZipFile(files,config,true,args.length==1?1536L*1024*1024:65536);
            if (!z.isSplitArchive() || !z.isValidZipFile()) throw new Exception("invalid split");
        }
    }
}
